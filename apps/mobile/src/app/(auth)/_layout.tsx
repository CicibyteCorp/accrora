import { Stack } from 'expo-router';
import { useColors } from '../../ui/index.tsx';

export const unstable_settings = { initialRouteName: 'sign-in' };

export default function AuthLayout() {
  const colors = useColors();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />;
}
