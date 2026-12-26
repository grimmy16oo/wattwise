import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

import { Typography } from '@/constants/typography';

const C = {
  bg: '#0D0E10',
  surfaceDark: '#1A1C1F',
  surfaceLight: '#FFFFFF',
  lime: '#C8F744',
  textLight: '#FFFFFF',
  textDark: '#0D0E10',
  muted: '#8E939B',
  borderDark: '#26292E',
};

export function LandingScreen({
  onContinue,
  onSignIn,
}: {
  onContinue: () => void;
  onSignIn: () => void;
}) {
  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.container}>
        {/* Top Bar */}
        <View style={styles.topBar}>
          <View style={styles.brandRow}>
            <Image
              source={require('../assets/images/tabIcons/logo.jpeg')}
              style={{ width: 26, height: 26 }}
              resizeMode="contain"
            />
            <Text style={styles.brandText}>WattWise</Text>
          </View>
          <Pressable onPress={onContinue}>
            <Text style={styles.skipText}>Skip</Text>
          </Pressable>
        </View>

        {/* Hero Title */}
        <View style={styles.heroSection}>
          <Text style={styles.heroTitle}>Energy Data{'\n'}That Works{'\n'}For You</Text>
        </View>

        {/* Feature Cards */}
        <View style={styles.cardsRow}>
          <View style={styles.whiteCard}>
            <View style={styles.cardTop}>
              <View style={styles.iconBoxDark}>
                <Text style={styles.iconTextLight}>ML</Text>
              </View>
              <View style={styles.plusCircle}>
                <Text style={styles.plusText}>+</Text>
              </View>
            </View>
            <Text style={styles.cardTitle}>Appliance{'\n'}Detection</Text>
          </View>

          <View style={styles.limeCard}>
            <View style={styles.cardTop}>
              <View style={styles.iconBoxDark}>
                <Text style={styles.iconTextLime}>!</Text>
              </View>
            </View>
            <Text style={styles.cardTitle}>Grid{'\n'}Alerts</Text>
          </View>
        </View>

        {/* Bottom Navigation */}
        <View style={styles.bottomNav}>
          <View style={styles.circleDark}>
            <Text style={styles.arrowLight}>←</Text>
          </View>
          <Pressable onPress={onContinue} style={styles.circleLime}>
            <Text style={styles.arrowDark}>→</Text>
          </Pressable>
          <Pressable onPress={onSignIn} style={styles.authPill}>
            <Text style={styles.authPillText}>Sign In / Sign Up</Text>
          </Pressable>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  container: { flex: 1, paddingTop: 12, paddingBottom: 24, justifyContent: 'space-between' },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 22 },
  brandRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  brandText: { ...Typography.heading.bold, color: C.textLight, fontSize: 19 },
  skipText: { ...Typography.body.semiBold, color: C.muted, fontSize: 14, textDecorationLine: 'underline' },
  heroSection: { paddingHorizontal: 22, marginTop: 28 },
  heroTitle: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 38, lineHeight: 43, letterSpacing: -0.8 },
  cardsRow: { flexDirection: 'row', gap: 14, paddingLeft: 22, marginTop: 'auto', marginBottom: 22 },
  whiteCard: {
    flex: 1.4,
    backgroundColor: C.surfaceLight,
    borderRadius: 28,
    padding: 20,
    height: 210,
    justifyContent: 'space-between',
  },
  limeCard: {
    flex: 1,
    backgroundColor: C.lime,
    borderTopLeftRadius: 28,
    borderBottomLeftRadius: 28,
    padding: 20,
    height: 210,
    justifyContent: 'space-between',
  },
  cardTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  iconBoxDark: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: C.textDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconTextLight: { ...Typography.body.bold, color: C.textLight, fontSize: 12 },
  iconTextLime: { ...Typography.body.bold, color: C.lime, fontSize: 16 },
  plusCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#E5E7EB',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusText: { fontSize: 19, color: C.textDark },
  cardTitle: { ...Typography.heading.bold, color: C.textDark, fontSize: 19, lineHeight: 23 },
  bottomNav: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 22 },
  circleDark: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: C.surfaceDark,
    borderWidth: 1,
    borderColor: C.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circleLime: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowLight: { color: C.textLight, fontSize: 18 },
  arrowDark: { color: C.textDark, fontSize: 18, fontWeight: '700' },
  authPill: {
    marginLeft: 'auto',
    backgroundColor: C.surfaceDark,
    borderWidth: 1,
    borderColor: C.borderDark,
    borderRadius: 999,
    paddingHorizontal: 18,
    paddingVertical: 13,
  },
  authPillText: { ...Typography.body.bold, color: C.textLight, fontSize: 13 },
});
