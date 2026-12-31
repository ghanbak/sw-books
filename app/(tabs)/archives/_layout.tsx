import { Stack } from 'expo-router';
import { Platform } from 'react-native';

import { useFontPref } from '@/lib/font-prefs';
import { scrolledHeaderBlur } from '@/lib/header-blur';

export default function ArchivesLayout() {
	const { fontFamily } = useFontPref();
	return (
		<Stack
			screenOptions={{
				headerLargeTitle: true,
				headerShadowVisible: false,
				headerTitleStyle: { fontFamily },
				headerLargeTitleStyle: { fontFamily },
				headerTransparent: Platform.OS === 'ios',
				headerBlurEffect: scrolledHeaderBlur(Platform),
			}}
		>
			<Stack.Screen name="index" options={{ title: 'Archives' }} />
		</Stack>
	);
}
