import { Image } from 'expo-image';
import { SymbolView } from 'expo-symbols';
import { Alert, Platform, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Text } from '@/components/ui/text';
import { tokens } from '@/constants/tokens';
import { signInWithApple, signInWithGoogle } from '@/lib/auth';
import { reportAuthError } from '@/lib/auth-error-copy';
import { signInAsDevUser } from '@/lib/supabase';

export default function LoginScreen() {
	const insets = useSafeAreaInsets();

	async function handleGoogle() {
		try {
			await signInWithGoogle();
		} catch (error) {
			Alert.alert('Google sign-in failed', reportAuthError('Google sign-in', error));
		}
	}

	async function handleApple() {
		try {
			await signInWithApple();
		} catch (error) {
			if (isAppleCancellation(error)) return;
			Alert.alert('Apple sign-in failed', reportAuthError('Apple sign-in', error));
		}
	}

	async function handleDev() {
		const error = await signInAsDevUser();
		if (error) {
			Alert.alert('Dev sign-in failed', error);
		}
	}

	return (
		<>
			<ScrollView
				style={styles.container}
				contentContainerStyle={[
					styles.content,
					{ paddingTop: insets.top, paddingBottom: insets.bottom },
				]}
				alwaysBounceVertical={false}
			>
				<View style={styles.heroSection}>
					<View style={styles.logoCircle}>
						<Image
							source={require('@/assets/images/icon.png')}
							style={{ width: 96, height: 96, borderRadius: 16 }}
						/>
					</View>
					<Text style={styles.title}>Ossus Archives</Text>
					<Text style={styles.subtitle}>
						Discover and track your favorite novels from a galaxy far, far away.
					</Text>
				</View>

				<View style={styles.buttonStack}>
					{Platform.OS === 'ios' && (
						<Pressable
							style={[styles.button, styles.appleButton]}
							onPress={handleApple}
							accessibilityRole="button"
						>
							<SymbolView name="apple.logo" size={18} tintColor="#000" />
							<Text style={styles.appleButtonText}>Continue with Apple</Text>
						</Pressable>
					)}

					<Pressable
						style={[styles.button, styles.googleButton]}
						onPress={handleGoogle}
						accessibilityRole="button"
					>
						<GoogleGlyph />
						<Text style={styles.googleButtonText}>Continue with Google</Text>
					</Pressable>

					{__DEV__ && (
						<Pressable
							style={[styles.button, styles.devButton]}
							onPress={handleDev}
							accessibilityRole="button"
						>
							<Text style={styles.devButtonText}>Continue as Dev User</Text>
						</Pressable>
					)}
				</View>

				<Text style={styles.legal}>
					By continuing, you agree to use this app for personal book tracking.
				</Text>
			</ScrollView>
			{/* Keeps scrolled text from running under the clock. */}
			<View pointerEvents="none" style={[styles.statusBarCover, { height: insets.top }]} />
		</>
	);
}

function isAppleCancellation(error: unknown) {
	return (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		(error as { code: unknown }).code === 'ERR_REQUEST_CANCELED'
	);
}

function GoogleGlyph() {
	return (
		<Image
			source={{
				uri: 'https://www.gstatic.com/marketing-cms/assets/images/d5/dc/cfe9ce8b4425b410b49b7f2dd3f3/g.webp=s48-fcrop64=1,00000000ffffffff-rw',
			}}
			style={{ width: 18, height: 18 }}
			contentFit="contain"
			// Decorative: the button's own text names it.
			accessible={false}
			accessibilityElementsHidden
			importantForAccessibility="no-hide-descendants"
		/>
	);
}

const styles = StyleSheet.create({
	container: {
		flex: 1,
		backgroundColor: tokens.surface.background,
	},
	content: {
		flexGrow: 1,
		paddingHorizontal: 32,
	},
	statusBarCover: {
		position: 'absolute',
		top: 0,
		left: 0,
		right: 0,
		backgroundColor: tokens.surface.background,
	},
	heroSection: {
		flexGrow: 1,
		flexShrink: 0,
		alignItems: 'center',
		justifyContent: 'center',
	},
	logoCircle: {
		width: 96,
		height: 96,
		borderRadius: 48,
		backgroundColor: tokens.surface.card,
		borderWidth: 1,
		borderColor: tokens.border.accent,
		alignItems: 'center',
		justifyContent: 'center',
		marginBottom: 24,
	},
	logoText: {
		fontSize: 32,
		fontWeight: '800',
		color: tokens.accent.primary,
		letterSpacing: 1,
	},
	title: {
		fontSize: 28,
		fontWeight: '700',
		letterSpacing: 1.5,
		color: tokens.text.primary,
		marginBottom: 8,
		textAlign: 'center',
	},
	subtitle: {
		fontSize: 15,
		color: tokens.text.secondary,
		textAlign: 'center',
		maxWidth: 280,
		lineHeight: 22,
	},
	buttonStack: {
		gap: 12,
		marginBottom: 32,
	},
	button: {
		flexDirection: 'row',
		alignItems: 'center',
		justifyContent: 'center',
		gap: 10,
		// Grows with Larger Text; 52pt at default size (16pt label ≈ 19pt line + 2×12).
		minHeight: 52,
		paddingVertical: 12,
		paddingHorizontal: 16,
		borderRadius: 12,
	},
	appleButton: {
		backgroundColor: '#FFFFFF',
	},
	appleButtonText: {
		flexShrink: 1,
		textAlign: 'center',
		fontSize: 16,
		fontWeight: '600',
		color: '#000',
	},
	googleButton: {
		backgroundColor: '#FFFFFF',
	},
	googleButtonText: {
		flexShrink: 1,
		textAlign: 'center',
		fontSize: 16,
		fontWeight: '600',
		color: '#1F1F1F',
	},
	devButton: {
		backgroundColor: 'transparent',
		borderWidth: 1,
		borderColor: tokens.border.subtle,
	},
	devButtonText: {
		flexShrink: 1,
		textAlign: 'center',
		fontSize: 14,
		fontWeight: '500',
		color: tokens.text.secondary,
	},
	legal: {
		fontSize: 12,
		color: tokens.text.tertiary,
		textAlign: 'center',
		lineHeight: 18,
	},
});
