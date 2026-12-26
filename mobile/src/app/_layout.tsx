import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useState } from 'react';
import { useColorScheme } from 'react-native';
import { useRouter } from 'expo-router';
import { useFonts } from 'expo-font';

import { fontMap } from '@/constants/typography';
import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { LandingScreen } from '@/components/landing-screen';
import AuthScreen from '@/app/auth';
import { ProfileProvider } from '@/contexts/profile-context';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
  const colorScheme = useColorScheme();
  const [fontsLoaded, fontError] = useFonts(fontMap);
  const [showLanding, setShowLanding] = useState(true);
  const [showAuth, setShowAuth] = useState(false);

  if (!fontsLoaded && !fontError) {
    return null;
  }

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <ProfileProvider>
        <AnimatedSplashOverlay />
        {showAuth ? (
          <AuthScreen onDone={() => setShowAuth(false)} />
        ) : showLanding ? (
          <LandingScreen
            onContinue={() => setShowLanding(false)}
            onSignIn={() => {
              setShowLanding(false);
              setShowAuth(true);
            }}
          />
        ) : (
          <AppTabs />
        )}
      </ProfileProvider>
    </ThemeProvider>
  );
}
