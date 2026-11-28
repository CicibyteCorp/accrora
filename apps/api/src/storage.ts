// Fiş deposu: web kökü dışında özel dizin (kök ve kiracı dizinleri 700, dosyalar 600).
// Dosya adı sunucuda üretilir: "<tenant_id>/<uuid>"; kullanıcı girdisi yola hiç girmez.
import { createHash, randomUUID } from 'node:crypto';
import { chmod, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class AttachmentStore {
  readonly root: string;
  constructor(root: string) {
    this.root = resolve(root);
  }

  #path(key: string): string {
    if (!KEY.test(key)) throw new Error('invalid storage key');
    const full = resolve(join(this.root, key));
    if (!full.startsWith(this.root + sep)) throw new Error('storage key escapes root');
    return full;
  }

  async #ensureDir(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
  }

  /** Dosyayı yazar; yeni anahtarı ve SHA-256 özetini döner. Var olan dosyanın üzerine yazmaz. */
  async put(tenantId: string, data: Buffer): Promise<{ key: string; sha256: string }> {
    const key = `${tenantId}/${randomUUID()}`;
    const full = this.#path(key);
    await this.#ensureDir(this.root);
    await this.#ensureDir(join(this.root, tenantId));
    await writeFile(full, data, { mode: 0o600, flag: 'wx' });
    await chmod(full, 0o600);
    return { key, sha256: createHash('sha256').update(data).digest('hex') };
  }

  async get(key: string): Promise<Buffer> {
    return readFile(this.#path(key));
  }

  /** Yalnız aynı istekte yazılıp veritabanına kaydedilemeyen (yetim) dosya için. */
  async discard(key: string): Promise<void> {
    await unlink(this.#path(key)).catch(() => {});
  }
}

export const sha256 = (data: Buffer) => createHash('sha256').update(data).digest('hex');

/**
 * Karantina: zararlı bulunan yüklemeler incelenmek üzere ayrı özel dizinde (700/600) saklanır, hiçbir uç
 * noktadan sunulmaz ve ek kaydı oluşmaz. Ad sunucuda üretilir: "<tenant_id>/<uuid>".
 */
export class QuarantineStore {
  readonly #store: AttachmentStore;
  constructor(root: string) {
    this.#store = new AttachmentStore(root);
  }
  get root(): string {
    return this.#store.root;
  }
  async put(tenantId: string, data: Buffer): Promise<{ key: string; sha256: string }> {
    return this.#store.put(tenantId, data);
  }
}
