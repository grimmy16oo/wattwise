import { useEffect, useState } from 'react';
import {
  Alert,
  Image,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import { signOut } from 'firebase/auth';

import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { NotificationBellButton } from '@/components/notification-bell';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';
import {
  exportReadingsCsv,
  getAlerts,
  getDemoMode,
  getDeviceStatus,
  setDemoMode,
  updateOverloadThreshold,
} from '@/services/api';
import { API_BASE_URL } from '@/services/config';
import { firebaseAuth } from '@/services/firebase';
import {
  DEFAULT_ELECTRICITY_TARIFF,
  DEFAULT_MONTHLY_BUDGET,
  getStoredMonthlyBudget,
  getStoredTariff,
  saveStoredMonthlyBudget,
  saveStoredTariff,
} from '@/services/storage';
import { DeviceStatus } from '@/services/types';

const C = {
  bg: '#000000',
  surfaceDark: '#151716',
  surfaceLight: '#FFFFFF',
  violet: '#7F3AED',
  lime: '#C6FF34',
  textLight: '#FFFFFF',
  textDark: '#000000',
  muted: '#8E939B',
  borderDark: '#232625',
  red: '#EF4444',
};

const BERC_SLABS = [
  { label: '0–75', rate: '5.26' },
  { label: '76–200', rate: '8.50' },
  { label: '201–300', rate: '9.10' },
];

const RUNTIME_DELAY_OPTIONS = [15, 30, 45, 60, 90, 120];

export default function SettingsScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { initials, avatarUri, clearProfile } = useProfile();

  const [tariff, setTariff] = useState(DEFAULT_ELECTRICITY_TARIFF.toFixed(2));
  const [monthlyBudget, setMonthlyBudget] = useState(DEFAULT_MONTHLY_BUDGET.toString());
  const [overloadLimit, setOverloadLimit] = useState(35);
  const [voltageSagLimit, setVoltageSagLimit] = useState(200);
  const [runtimeDelayIdx, setRuntimeDelayIdx] = useState(2); // 45 min default
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [overloadAlerting, setOverloadAlerting] = useState(true);
  const [deviceStatus, setDeviceStatus] = useState<DeviceStatus | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([
      getStoredTariff(),
      getStoredMonthlyBudget(),
      getDeviceStatus(),
      getDemoMode(),
      getAlerts(),
    ]).then(([storedTariff, storedBudget, status, demo, alertsRes]) => {
      if (!active) return;
      setTariff(storedTariff.toFixed(2));
      setMonthlyBudget(storedBudget.toFixed(0));
      setDeviceStatus(status.data);
      setDemoEnabled(demo);
      if (alertsRes.data?.overloadThresholdW) {
        setOverloadLimit(alertsRes.data.overloadThresholdW);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const toggleDemoMode = async (next: boolean) => {
    setDemoEnabled(next);
    const ok = await setDemoMode(next);
    if (!ok) {
      setDemoEnabled(!next);
      Alert.alert('Backend unreachable', 'Could not update Demo / Simulation Mode.');
    }
  };

  const stepOverload = async (delta: number) => {
    const next = Math.max(5, overloadLimit + delta);
    setOverloadLimit(next);
    await updateOverloadThreshold(next);
  };

  const stepVoltageSag = (delta: number) => {
    setVoltageSagLimit((v) => Math.min(220, Math.max(180, v + delta)));
  };

  const stepRuntimeDelay = (delta: number) => {
    setRuntimeDelayIdx((idx) => Math.min(RUNTIME_DELAY_OPTIONS.length - 1, Math.max(0, idx + delta)));
  };

  const saveTariff = async () => {
    const value = Number(tariff);
    if (!tariff.trim() || !Number.isFinite(value) || value <= 0) {
      Alert.alert('Invalid tariff', 'Please enter a valid electricity rate.');
      return;
    }
    const saved = await saveStoredTariff(value);
    if (saved) Alert.alert('Saved', `Tariff set to Tk ${value.toFixed(2)}/kWh.`);
  };

  const saveBudget = async () => {
    const value = Number(monthlyBudget);
    if (!monthlyBudget.trim() || !Number.isFinite(value) || value <= 0) {
      Alert.alert('Invalid budget', 'Please enter a valid monthly BDT budget.');
      return;
    }
    const saved = await saveStoredMonthlyBudget(value);
    if (saved) Alert.alert('Saved', `Monthly budget set to Tk ${value.toFixed(0)}.`);
  };

  const handleExportCsv = async () => {
    setExporting(true);
    const res = await exportReadingsCsv(deviceStatus?.deviceId);
    setExporting(false);
    if (res.data) {
      await Share.share({ message: res.data, title: 'wattwise-readings.csv' });
    } else {
      Alert.alert('Export failed', res.error || 'Could not export CSV.');
    }
  };

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          try {
            await signOut(firebaseAuth);
          } catch {}
          await clearProfile();
          router.push('/auth');
        },
      },
    ]);
  };

  const runtimeMinutes = RUNTIME_DELAY_OPTIONS[runtimeDelayIdx];
  const runtimeLabel = runtimeMinutes >= 60 ? `${runtimeMinutes / 60} hr${runtimeMinutes > 60 ? 's' : ''}` : `${runtimeMinutes} min`;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar style="light" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance + 36 }]}
      >
        {/* Top Bar */}
        <View style={styles.topBar}>
          <Text style={styles.nodeTag}>{deviceStatus?.deviceId || 'wattwise-esp32'}</Text>
          <View style={styles.topRight}>
            <NotificationBellButton onPress={() => router.push('/alerts')} />
            <Pressable onPress={() => router.push('/profile')} style={styles.avatarCircle}>
              {avatarUri ? (
                <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
              ) : (
                <Text style={styles.avatarText}>{initials}</Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Title & Build Badge */}
        <View style={styles.titleRow}>
          <Text style={styles.pageTitle}>Settings &{'\n'}App Config</Text>
          <View style={styles.buildBadge}>
            <Text style={styles.buildVersion}>v1.0</Text>
            <Text style={styles.buildLabel}>Build</Text>
          </View>
        </View>

        {/* 1. SIMULATION MODE (Violet #7F3AED) */}
        <Text style={styles.sectionLabel}>SIMULATION MODE</Text>
        <View style={styles.violetCard}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={styles.violetTitle}>Demo Simulation Mode</Text>
              <Text style={styles.violetSub}>
                {demoEnabled
                  ? 'Active · Generating simulated Fan, Glue Gun & spike loads'
                  : 'Simulate loads without ESP32 hardware connected'}
              </Text>
            </View>
            <Switch
              value={demoEnabled}
              onValueChange={toggleDemoMode}
              trackColor={{ false: 'rgba(255,255,255,0.28)', true: C.lime }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* 2. ELECTRICAL THRESHOLDS */}
        <Text style={styles.sectionLabel}>ELECTRICAL THRESHOLDS</Text>
        <View style={styles.darkCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Overload Trip Limit</Text>
            <View style={styles.stepper}>
              <Pressable onPress={() => void stepOverload(-5)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepValue}>{overloadLimit} W</Text>
              <Pressable onPress={() => void stepOverload(5)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.darkCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Voltage Sag Warning</Text>
            <View style={styles.stepper}>
              <Pressable onPress={() => stepVoltageSag(-5)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepValue}>{voltageSagLimit} V</Text>
              <Pressable onPress={() => stepVoltageSag(5)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.darkCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Forgotten-On Delay</Text>
            <View style={styles.stepper}>
              <Pressable onPress={() => stepRuntimeDelay(-1)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepValue}>{runtimeLabel}</Text>
              <Pressable onPress={() => stepRuntimeDelay(1)} style={styles.stepBtn}>
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </View>

        <View style={styles.darkCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Overload Alerting</Text>
            <Switch
              value={overloadAlerting}
              onValueChange={setOverloadAlerting}
              trackColor={{ false: '#232625', true: C.lime }}
              thumbColor="#FFFFFF"
            />
          </View>
        </View>

        {/* 3. BILLING & BUDGET */}
        <Text style={styles.sectionLabel}>BILLING & BUDGET</Text>
        <View style={styles.darkCard}>
          <View>
            <Text style={styles.cardTitle}>Tariff Slab Rate</Text>
            <Text style={styles.cardSub}>Bangladesh BERC Residential (LT-A)</Text>
          </View>

          <View style={styles.slabPills}>
            {BERC_SLABS.map((slab) => {
              const active = tariff === slab.rate;
              return (
                <Pressable
                  key={slab.label}
                  onPress={() => setTariff(slab.rate)}
                  style={[styles.slabPill, active && styles.slabPillActive]}
                >
                  <Text style={[styles.slabPillText, active && { color: C.textDark }]}>
                    {slab.label} · ৳{slab.rate}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.inputRow}>
            <TextInput
              value={tariff}
              onChangeText={setTariff}
              keyboardType="decimal-pad"
              style={styles.input}
            />
            <Pressable onPress={saveTariff} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>Save Tk/kWh</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.darkCard}>
          <View style={styles.rowBetween}>
            <Text style={styles.cardTitle}>Monthly Budget Cap</Text>
            <Text style={styles.cardValueLime}>Tk {monthlyBudget} / mo</Text>
          </View>
          <View style={styles.inputRow}>
            <TextInput
              value={monthlyBudget}
              onChangeText={setMonthlyBudget}
              keyboardType="numeric"
              style={styles.input}
            />
            <Pressable onPress={saveBudget} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>Save Budget</Text>
            </Pressable>
          </View>
        </View>

        {/* 4. HARDWARE & DATA */}
        <Text style={styles.sectionLabel}>HARDWARE & DATA</Text>
        <View style={styles.darkListCard}>
          <View style={styles.darkRow}>
            <Text style={styles.darkRowText}>PZEM-004T Calibration · 220V/50Hz</Text>
            <Text style={styles.darkRowChevron}>›</Text>
          </View>
          <View style={styles.darkRow}>
            <Text style={styles.darkRowText} numberOfLines={1}>
              API Server URL · {API_BASE_URL}
            </Text>
            <Text style={styles.darkRowChevron}>›</Text>
          </View>
          <Pressable
            onPress={handleExportCsv}
            disabled={exporting}
            style={[styles.darkRow, { borderBottomWidth: 0 }]}
          >
            <Text style={styles.darkRowText}>
              {exporting ? 'Exporting CSV...' : 'Export CSV Data Logs'}
            </Text>
            <Text style={styles.darkRowChevron}>›</Text>
          </Pressable>
        </View>

        {/* 5. ACCOUNT / SIGN OUT */}
        <Pressable onPress={handleSignOut} style={styles.signOutCard}>
          <Text style={styles.signOutText}>Sign Out</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 14 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  nodeTag: {
    ...Typography.body.semiBold,
    color: C.muted,
    backgroundColor: C.surfaceDark,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
    fontSize: 12,
    overflow: 'hidden',
  },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconCircleDark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surfaceDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellIcon: { fontSize: 15 },
  alertDot: {
    position: 'absolute',
    top: 8,
    right: 9,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: C.lime,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surfaceDark,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: 40, height: 40, borderRadius: 20 },
  avatarText: { ...Typography.heading.bold, color: C.lime, fontSize: 13 },

  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pageTitle: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 28, lineHeight: 33, letterSpacing: -0.5 },
  buildBadge: {
    backgroundColor: C.surfaceDark,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: 'center',
  },
  buildVersion: { ...Typography.number.bold, color: C.textLight, fontSize: 18 },
  buildLabel: { ...Typography.body.regular, color: C.muted, fontSize: 10 },

  sectionLabel: { ...Typography.body.bold, color: C.muted, fontSize: 10, letterSpacing: 1, marginTop: 4 },

  // Violet Demo Card
  violetCard: {
    backgroundColor: C.violet,
    borderRadius: 22,
    paddingHorizontal: 18,
    paddingVertical: 16,
  },
  violetTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 16 },
  violetSub: { ...Typography.body.regular, color: '#EDE9FE', fontSize: 11, marginTop: 3 },

  // Dark Cards
  darkCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 15,
    gap: 10,
  },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cardTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 14 },
  cardSub: { ...Typography.body.regular, color: C.muted, fontSize: 11, marginTop: 2 },
  cardValueLime: { ...Typography.heading.bold, color: C.lime, fontSize: 13 },

  stepper: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepBtn: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: C.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: { ...Typography.heading.bold, color: C.textLight, fontSize: 16 },
  stepValue: { ...Typography.heading.bold, color: C.lime, fontSize: 14, minWidth: 44, textAlign: 'center' },

  slabPills: { flexDirection: 'row', gap: 8 },
  slabPill: {
    flex: 1,
    backgroundColor: C.bg,
    paddingVertical: 8,
    borderRadius: 999,
    alignItems: 'center',
  },
  slabPillActive: { backgroundColor: C.lime },
  slabPillText: { ...Typography.body.bold, color: C.muted, fontSize: 10 },

  inputRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  input: {
    flex: 1,
    backgroundColor: C.bg,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    ...Typography.body.semiBold,
    color: C.textLight,
    fontSize: 13,
  },
  saveBtn: {
    backgroundColor: C.lime,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
  },
  saveBtnText: { ...Typography.body.bold, color: C.textDark, fontSize: 11 },

  darkListCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 20,
    paddingHorizontal: 18,
  },
  darkRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 15,
    borderBottomWidth: 1,
    borderBottomColor: C.borderDark,
  },
  darkRowText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 12, flex: 1, paddingRight: 8 },
  darkRowChevron: { color: C.muted, fontSize: 18, fontWeight: '600' },

  signOutCard: {
    backgroundColor: '#2A1215',
    borderRadius: 18,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  signOutText: { ...Typography.body.bold, color: '#F87171', fontSize: 14 },
});
