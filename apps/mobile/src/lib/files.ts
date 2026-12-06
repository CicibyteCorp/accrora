// Dosyalar: fiş çekme/seçme ve kimlik doğrulamalı indirip paylaşma.
// İndirilen mali belgeler yalnız uygulama önbelleğinde tek bir klasörde durur; her yeni indirmede ve çıkışta
// `clearSharedFiles()` ile silinir. Depolama izni istenmez.
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { ApiError } from '../../../../packages/api-client/src/index.ts';
import type { Api } from '../api/http.ts';
import { safeFileName } from '../features/commerce/logic.ts';

/** Sunucunun dosya sınırı (10 MB); tür sunucuda içerikten denetlenir. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

export interface PickedFile {
  uri: string;
  name: string;
  size: number | null;
}

/** Kamera ile fiş fotoğrafı. İzin yalnız bu an istenir; vazgeçilirse null, izin verilmezse 'denied'. */
export async function takePhoto(): Promise<PickedFile | 'denied' | null> {
  const permission = await ImagePicker.requestCameraPermissionsAsync();
  if (!permission.granted) return 'denied';
  const result = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7, exif: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  return { uri: asset.uri, name: asset.fileName ?? `receipt-${Date.now()}.jpg`, size: asset.fileSize ?? null };
}

export async function pickFile(): Promise<PickedFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: TYPES, copyToCacheDirectory: true, multiple: false });
  const asset = result.canceled ? undefined : result.assets[0];
  if (!asset) return null;
  return { uri: asset.uri, name: asset.name, size: asset.size ?? null };
}

/** Yükleme gövdesi: expo-file-system `File` Blob arayüzünü uygular ve expo/fetch ile gönderilir. */
export const asBlob = (picked: PickedFile) => new File(picked.uri) as unknown as Blob;

const shareDirectory = () => new Directory(Paths.cache, 'accrora-share');

export function clearSharedFiles(): void {
  const directory = shareDirectory();
  if (directory.exists) directory.delete();
}

/** `url`'i oturum belirteciyle indirir ve Android paylaşım sayfasını açar (PDF, CSV, ek). */
export async function shareDownload(api: Api, url: string, filename: string, mimeType: string): Promise<void> {
  const response = await api.fetch(url);
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(response.status, body?.error?.code ?? 'http_error', body?.error?.message ?? `HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!(await Sharing.isAvailableAsync())) throw new ApiError(0, 'sharing_unavailable', 'sharing is not available');
  clearSharedFiles();
  shareDirectory().create({ intermediates: true, idempotent: true });
  const file = new File(shareDirectory(), safeFileName(filename));
  file.create({ overwrite: true });
  file.write(bytes);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename });
}
