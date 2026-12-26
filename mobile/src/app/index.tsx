import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { NotificationBellButton } from '@/components/notification-bell';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';
import {
  getAlerts,
  getDemoMode,
  getDeviceStatus,
  getHealth,
  getLatestReading,
  getReadingHistory,
  getReadingSummary,
  setDemoMode,
} from '@/services/api';
import {
  DEFAULT_ELECTRICITY_TARIFF,
  DEFAULT_MONTHLY_BUDGET,
  getStoredMonthlyBudget,
  getStoredTariff,
} from '@/services/storage';
import { DeviceStatus, GridAlert, Reading, ReadingSummary } from '@/services/types';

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
  amber: '#F59E0B',
};

const READING_STALE_AFTER_MS = 12000;

function calculateBangladeshBill(kwh: number): number {
  if (kwh <= 0) return 42 * 1.05;
  let energyCost = 0;
  if (kwh <= 50) {
    energyCost = kwh * 4.63;
  } else {
    let rem = kwh;
    const slabs: [number, number][] = [
      [75, 5.26],
      [125, 8.5],
      [100, 9.1],
      [100, 9.62],
      [200, 15.01],
      [Infinity, 17.35],
    ];
    for (const [limit, rate] of slabs) {
      const used = Math.min(rem, limit);
      energyCost += used * rate;
      rem -= used;
      if (rem <= 0) break;
    }
  }
  return (energyCost + 42) * 1.05;
}

function formatApplianceName(key?: string | null): string {
  if (!key) return 'Standby';
  if (key === 'led_bulb') return 'LED Bulb';
  if (key === 'electric_fan') return 'Electric Fan';
  if (key === 'glue_gun') return 'Glue Gun';
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function HomeScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { displayName, initials, avatarUri } = useProfile();

  const [reading, setReading] = useState<Reading | null>(null);
  const [history, setHistory] = useState<Reading[]>([]);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [summary, setSummary] = useState<ReadingSummary | null>(null);
  const [alerts, setAlerts] = useState<GridAlert[]>([]);
  const [dismissedAlertId, setDismissedAlertId] = useState<string | null>(null);
  const [demoEnabled, setDemoEnabled] = useState(false);
  const [tariff, setTariff] = useState(DEFAULT_ELECTRICITY_TARIFF);
  const [monthlyBudget, setMonthlyBudget] = useState(DEFAULT_MONTHLY_BUDGET);
  const [backendOnline, setBackendOnline] = useState(false);
  const [simCutHours, setSimCutHours] = useState(2);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [readingIsStale, setReadingIsStale] = useState(false);

  const refreshInFlight = useRef(false);
  const deviceIdRef = useRef<string | undefined>(undefined);
  const readingTimestampRef = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const [statusResult, healthResult, storedTariff, storedBudget, demo] = await Promise.all([
        getDeviceStatus(),
        getHealth(),
        getStoredTariff(),
        getStoredMonthlyBudget(),
        getDemoMode(),
      ]);
      setTariff(storedTariff);
      setMonthlyBudget(storedBudget);
      setDemoEnabled(demo);

      if (statusResult.data) {
        setDevice(statusResult.data);
        deviceIdRef.current = statusResult.data.deviceId;
      }
      const deviceId = statusResult.data?.deviceId || deviceIdRef.current || 'wattwise-esp32';
      const [latestResult, historyResult, summaryResult, alertsResult] = await Promise.all([
        getLatestReading({ deviceId, source: 'hardware' }),
        getReadingHistory({ deviceId, source: 'hardware', limit: 10 }),
        getReadingSummary({ deviceId, timezoneOffsetMinutes: new Date().getTimezoneOffset() }),
        getAlerts(),
      ]);

      setBackendOnline(healthResult.data?.database === 'Connected');
      if (!latestResult.error) {
        if (!latestResult.isEmpty && latestResult.data) {
          setReading(latestResult.data);
          readingTimestampRef.current = latestResult.data.timestamp;
        } else {
          setReading(null);
          readingTimestampRef.current = undefined;
        }
      }
      setReadingIsStale(
        Boolean(
          readingTimestampRef.current &&
            Date.now() - Date.parse(readingTimestampRef.current) > READING_STALE_AFTER_MS
        )
      );
      if (!historyResult.error) setHistory(historyResult.data);
      if (!summaryResult.error && summaryResult.data) setSummary(summaryResult.data);
      if (alertsResult.data) setAlerts(alertsResult.data.alerts);
    } finally {
      setLoading(false);
      refreshInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void refresh(), 0);
    const timer = setInterval(() => void refresh(), 2000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [refresh]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const toggleDemo = async () => {
    const next = !demoEnabled;
    setDemoEnabled(next);
    const ok = await setDemoMode(next);
    if (!ok) setDemoEnabled(!next);
  };

  const connected = device?.deviceConnected === true;
  const pzemOnline = connected && device?.pzemConnected === true && !readingIsStale;
  const activeDevicesCount = [connected, pzemOnline, backendOnline].filter(Boolean).length;

  const applianceLabel = reading?.predictedAppliance
    ? formatApplianceName(reading.predictedAppliance)
    : reading?.mlOnline
      ? 'Analyzing...'
      : 'ML Offline';
  const confidencePct =
    typeof reading?.confidence === 'number' ? `${Math.round(reading.confidence * 100)}% ML` : 'Standby';

  const dailyKwh =
    summary?.daily?.available && summary.daily.energyKwh !== null
      ? summary.daily.energyKwh
      : reading?.energy ?? 0;
  const todayCost = dailyKwh * tariff;
  const projectedMonthlyKwh =
    summary?.monthly?.available && summary.monthly.energyKwh !== null && summary.monthly.energyKwh > 0
      ? summary.monthly.energyKwh
      : dailyKwh * 30;
  const forecastBill = calculateBangladeshBill(projectedMonthlyKwh);
  const budgetPct = Math.min(100, Math.round((forecastBill / Math.max(1, monthlyBudget)) * 100));
  const budgetBarColor = budgetPct >= 90 ? C.red : budgetPct >= 75 ? C.amber : C.lime;
  const co2Kg = projectedMonthlyKwh * 0.62;
  const currentHour = new Date().getHours();
  const isPeakHour = currentHour >= 17 && currentHour < 23;
  const hourlyCostBdt = reading ? ((reading.power / 1000) * tariff * 1.05).toFixed(2) : '0.00';

  const bars = history.slice(-8);
  const maxBarPower = Math.max(1, ...bars.map((b) => b.power));

  const latestAlert = alerts[0] || null;
  const forgottenAlert = alerts.find((a) => a.type === 'forgotten_on') || null;
  const slabWarning = summary?.slabStatus?.warningMessage || null;
  const contextualStrip = forgottenAlert
    ? {
        text: `Forgotten-On Alert: ${forgottenAlert.title} · ${forgottenAlert.message}`,
        target: '/alerts' as const,
        critical: true,
      }
    : slabWarning
      ? {
          text: `BERC Slab Warning: ${slabWarning}`,
          target: '/history' as const,
          critical: false,
        }
      : null;

  const fanSavedKwh = (15 * simCutHours * 30) / 1000;
  const simSavingsBdt = Math.max(
    0,
    calculateBangladeshBill(Math.max(projectedMonthlyKwh, 1)) -
      calculateBangladeshBill(Math.max(0, Math.max(projectedMonthlyKwh, 1) - fanSavedKwh))
  );

  const topAppliance = summary?.applianceBreakdown?.length
    ? [...summary.applianceBreakdown].sort((a, b) => (b.costBdt ?? 0) - (a.costBdt ?? 0))[0]
    : null;
  const topApplianceDailyCost = topAppliance
    ? topAppliance.costBdt ?? topAppliance.energyKwh * tariff * 1.05
    : reading
      ? (reading.power / 1000) * 24 * tariff * 1.05
      : 0;
  const topApplianceLabel = topAppliance
    ? formatApplianceName(topAppliance.appliance)
    : formatApplianceName(reading?.predictedAppliance);

  const freqDisplay = reading?.frequency ? `${reading.frequency.toFixed(1)} Hz` : '50.0 Hz';
  const gridIsHealthy = !latestAlert && (!reading || (reading.voltage >= 200 && reading.voltage <= 250));

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar style="light" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance + 20 }]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.lime]} tintColor={C.lime} />
        }
      >
        {/* Top Bar: Logo + WattWise + ESP32 Live + Bell + Avatar */}
        <View style={styles.topBar}>
          <View style={styles.topLeft}>
            <Pressable
              onPress={() => router.push('/settings')}
              accessibilityRole="button"
              accessibilityLabel="Open Settings"
            >
              <Image
                source={require('../assets/images/tabIcons/logo.jpeg')}
                style={{ width: 26, height: 26 }}
                resizeMode="contain"
              />
            </Pressable>
            <Text style={styles.brandText}>WattWise</Text>
            <View style={[styles.livePill, { backgroundColor: connected ? C.lime : C.surfaceDark }]}>
              <Text style={[styles.livePillText, { color: connected ? C.textDark : C.muted }]}>
                ● {connected ? 'ESP32 Live' : 'Offline'}
              </Text>
            </View>
          </View>

          <View style={styles.topRight}>
            <NotificationBellButton
              hasUnread={alerts.length > 0}
              onPress={() => router.push('/alerts')}
            />

            <Pressable
              onPress={() => router.push('/profile')}
              style={styles.avatarCircle}
              accessibilityRole="button"
              accessibilityLabel={`View Profile for ${displayName}`}
            >
              {avatarUri ? (
                <Image source={{ uri: avatarUri }} style={{ width: 40, height: 40, borderRadius: 20 }} />
              ) : (
                <Text style={styles.avatarText}>{initials}</Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Compact Anomaly Alert Pill */}
        {alerts.length > 0 && alerts[0].id !== dismissedAlertId && (
          <View style={styles.alertStrip}>
            <Text style={styles.alertStripText} numberOfLines={1}>
              ⚠ {alerts[0].title} ({alerts[0].value})
            </Text>
            <Pressable onPress={() => setDismissedAlertId(alerts[0].id)}>
              <Text style={styles.alertDismissText}>✕</Text>
            </Pressable>
          </View>
        )}

        {/* Title & Devices Counter */}
        <View style={styles.titleRow}>
          <Text style={styles.pageTitle}>Monitoring{'\n'}System</Text>
          <View style={styles.devicesBadge}>
            <Text style={styles.devicesCount}>{activeDevicesCount}</Text>
            <Text style={styles.devicesLabel}>Devices</Text>
          </View>
        </View>

        {/* Node Selector + Demo Toggle + Quick Arrow */}
        <View style={styles.nodeRow}>
          <Pressable onPress={() => router.push('/explore')} style={styles.nodePill}>
            <Text style={styles.nodePillText} numberOfLines={1}>
              ESP32 Main Node ⌄
            </Text>
          </Pressable>

          <Pressable
            onPress={() => void toggleDemo()}
            style={[styles.demoPill, demoEnabled && styles.demoPillActive]}
          >
            <Text style={[styles.demoPillText, demoEnabled && { color: C.textDark }]}>
              ● Demo: {demoEnabled ? 'ON' : 'OFF'}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => router.push('/explore')}
            style={styles.arrowCircleWhite}
            accessibilityRole="button"
            accessibilityLabel="Open Live Monitoring"
          >
            <Text style={styles.arrowIconDark}>↗</Text>
          </Pressable>
        </View>

        {/* Hero White Card: Current Power + ML + Trend + Appliance Image */}
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroLeft}>
              <Text style={styles.heroLabel}>Current Power</Text>
              {loading && !reading ? (
                <ActivityIndicator color={C.textDark} style={{ alignSelf: 'flex-start', marginVertical: 12 }} />
              ) : (
                <View style={styles.powerRow}>
                  <Text style={styles.powerValue}>{reading ? reading.power.toFixed(1) : '0.0'}</Text>
                  <Text style={styles.powerUnit}>W</Text>
                </View>
              )}

              <Text style={styles.metricsLine}>
                {reading
                  ? `${reading.voltage.toFixed(1)} V · ${reading.current.toFixed(2)} A · ${reading.powerFactor.toFixed(2)} PF · ${(reading.frequency ?? 50).toFixed(0)} Hz`
                  : 'Waiting for sensor data'}
              </Text>

              <Text style={styles.costRateLine}>
                ৳{hourlyCostBdt}/hr · {isPeakHour ? 'Peak Hours (5–11 PM)' : 'Off-Peak'}
              </Text>

              <Pressable onPress={() => router.push('/alerts')} style={styles.mlPill}>
                <Text style={styles.mlPillText}>
                  {applianceLabel} · {confidencePct}
                </Text>
              </Pressable>

              {/* Mini 2s power trend */}
              <View style={styles.sparkRow}>
                {bars.map((b, i) => (
                  <View key={b.sampleId || i} style={styles.sparkTrack}>
                    <View
                      style={[
                        styles.sparkFill,
                        { height: `${Math.max(15, (b.power / maxBarPower) * 100)}%` },
                      ]}
                    />
                  </View>
                ))}
              </View>
              <Text style={styles.sparkCaption}>2s power trend</Text>
            </View>

            <View style={styles.heroVisualBox}>
              {reading?.predictedAppliance === 'led_bulb' ||
              (!reading?.predictedAppliance && reading && reading.power >= 2 && reading.power < 9) ? (
                <Image
                  source={require('../assets/images/tabIcons/bulb.png')}
                  style={{ width: 108, height: 108 }}
                  resizeMode="contain"
                />
              ) : reading?.predictedAppliance === 'electric_fan' ||
                (!reading?.predictedAppliance && reading && reading.power >= 9 && reading.power < 22) ? (
                <Image
                  source={require('../assets/images/tabIcons/fan.png')}
                  style={{ width: 108, height: 108 }}
                  resizeMode="contain"
                />
              ) : reading?.predictedAppliance === 'glue_gun' ||
                (!reading?.predictedAppliance && reading && reading.power >= 22) ? (
                <Image
                  source={require('../assets/images/tabIcons/glue gun.png')}
                  style={{ width: 108, height: 108 }}
                  resizeMode="contain"
                />
              ) : (
                <Text style={styles.heroVisualEmoji}>⚡</Text>
              )}
            </View>
          </View>

          {contextualStrip && (
            <Pressable
              onPress={() => router.push(contextualStrip.target)}
              style={[
                styles.contextStrip,
                contextualStrip.critical ? styles.contextStripCritical : styles.contextStripWarning,
              ]}
            >
              <Text style={styles.contextStripText} numberOfLines={2}>
                {contextualStrip.text}
              </Text>
              <Text style={styles.contextStripArrow}>›</Text>
            </Pressable>
          )}
        </View>

        {/* Spotlight Card — What-If Savings Simulator (Lime-Green #C6FF2E) */}
        <Pressable
          onPress={() => router.push('/history')}
          style={styles.spotlightCard}
          accessibilityRole="button"
        >
          <View style={styles.spotlightHeader}>
            <View style={{ flex: 1 }}>
              <Text style={styles.spotlightTitle}>What-If Savings Simulator</Text>
              <Text style={styles.spotlightSubtitle}>
                See how small cuts lower your monthly bill.
              </Text>
            </View>
            <View style={styles.spotlightArrowCircle}>
              <Text style={styles.spotlightArrow}>↗</Text>
            </View>
          </View>

          <View style={styles.spotlightPreviewRow}>
            <Text style={styles.spotlightPreviewText}>
              Cut fan by {simCutHours} {simCutHours === 1 ? 'hr' : 'hrs'}/day → Save ~৳{simSavingsBdt.toFixed(0)}/mo
            </Text>

            <View style={styles.stepper}>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  setSimCutHours((h) => Math.max(0.5, Number((h - 0.5).toFixed(1))));
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.stepValue}>{simCutHours}h</Text>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  setSimCutHours((h) => Math.min(4, Number((h + 0.5).toFixed(1))));
                }}
                style={styles.stepBtn}
              >
                <Text style={styles.stepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>
        </Pressable>

        {/* 2x2 Metric Grid with Black / Violet / Lime Palette */}
        <View style={styles.gridRow}>
          <Pressable onPress={() => router.push('/history')} style={[styles.gridCard, { backgroundColor: C.violet }]}>
            <Text style={[styles.gridLabel, { color: '#EDE9FE' }]}>Today's Cost</Text>
            <Text style={[styles.gridValue, { color: C.textLight }]}>Tk {todayCost.toFixed(2)}</Text>
            <Text style={[styles.gridSub, { color: '#DDD6FE' }]}>{dailyKwh.toFixed(2)} kWh</Text>
          </Pressable>

          <Pressable onPress={() => router.push('/history')} style={[styles.gridCard, { backgroundColor: C.surfaceLight }]}>
            <Text style={styles.gridLabel}>Bill Forecast</Text>
            <Text style={styles.gridValue}>Tk {forecastBill.toFixed(2)}</Text>
            <Text style={styles.gridSub}>LT-A · 30d</Text>
          </Pressable>
        </View>

        <View style={styles.gridRow}>
          <Pressable onPress={() => router.push('/history')} style={[styles.gridCard, { backgroundColor: C.surfaceDark }]}>
            <Text style={styles.gridLabelLight}>Monthly Budget</Text>
            <Text style={styles.gridValueLight}>
              Tk {Math.round(forecastBill)} / {Math.round(monthlyBudget)}
            </Text>
            <View style={styles.budgetRow}>
              <View style={[styles.budgetTrack, { backgroundColor: '#232625' }]}>
                <View style={[styles.budgetFill, { width: `${budgetPct}%`, backgroundColor: budgetBarColor }]} />
              </View>
              <Text style={[styles.budgetPctText, { color: C.textLight }]}>{budgetPct}%</Text>
            </View>
          </Pressable>

          <Pressable onPress={() => router.push('/history')} style={[styles.gridCard, { backgroundColor: C.surfaceLight }]}>
            <View style={styles.carbonHeader}>
              <Text style={styles.carbonLeaf}>🌿</Text>
              <Text style={styles.gridLabel}>Carbon Impact</Text>
            </View>
            <Text style={styles.gridValue}>{co2Kg.toFixed(1)} kg CO₂</Text>
            <Text style={styles.gridSub}>0.62 kg / kWh</Text>
          </Pressable>
        </View>

        {/* New 2-Column Feature Grid: Per-Appliance Cost & Grid Health */}
        <View style={styles.gridRow}>
          <Pressable onPress={() => router.push('/history')} style={styles.gridCard}>
            <Text style={styles.gridLabel}>Per-Appliance Cost</Text>
            <Text style={styles.gridValue} numberOfLines={1}>{topApplianceLabel}</Text>
            <Text style={styles.gridSub}>৳{topApplianceDailyCost.toFixed(2)} / day · NILM</Text>
          </Pressable>

          <Pressable onPress={() => router.push('/alerts')} style={styles.gridCardDark}>
            <View style={styles.gridHealthTop}>
              <Text style={styles.gridLabelLight}>Grid Health</Text>
              <View style={[styles.healthDot, { backgroundColor: gridIsHealthy ? C.lime : C.amber }]} />
            </View>
            <Text style={styles.gridValueLight}>{freqDisplay}</Text>
            <Text style={styles.gridMetaLight}>
              {reading ? `${reading.voltage.toFixed(1)} V · ${readingIsStale ? 'Stale' : 'Live'}` : 'Waiting'}
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 18, paddingTop: 10, gap: 14 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  topLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  iconCircleDark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surfaceDark,
    borderWidth: 1,
    borderColor: C.borderDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  brandText: { ...Typography.heading.bold, color: C.textLight, fontSize: 18 },
  livePill: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  livePillText: { ...Typography.body.bold, fontSize: 10 },
  bellIcon: { fontSize: 15 },
  alertDot: {
    position: 'absolute',
    top: 7,
    right: 9,
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: C.lime,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#1E3A2F',
    borderWidth: 1,
    borderColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarText: { ...Typography.heading.bold, color: C.lime, fontSize: 13 },
  alertStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: C.surfaceDark,
    borderColor: C.borderDark,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 8,
  },
  alertStripText: { ...Typography.body.semiBold, color: C.lime, fontSize: 11, flex: 1 },
  alertDismissText: { ...Typography.body.bold, color: C.muted, fontSize: 12 },
  titleRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  pageTitle: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 28, lineHeight: 32, letterSpacing: -0.5 },
  devicesBadge: {
    backgroundColor: C.surfaceDark,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 8,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: C.borderDark,
  },
  devicesCount: { ...Typography.number.bold, color: C.textLight, fontSize: 18 },
  devicesLabel: { ...Typography.body.regular, color: C.muted, fontSize: 10 },
  nodeRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  nodePill: {
    flex: 1,
    backgroundColor: C.surfaceDark,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: C.borderDark,
  },
  nodePillText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 12 },
  demoPill: {
    backgroundColor: C.surfaceDark,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: C.borderDark,
  },
  demoPillActive: { backgroundColor: C.lime, borderColor: C.lime },
  demoPillText: { ...Typography.body.bold, color: C.muted, fontSize: 11 },
  arrowCircleWhite: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surfaceLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  arrowIconDark: { color: C.textDark, fontSize: 17, fontWeight: '700' },
  heroCard: {
    backgroundColor: C.surfaceLight,
    borderRadius: 24,
    padding: 18,
    gap: 12,
  },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  heroLeft: { flex: 1, gap: 5 },
  heroLabel: { ...Typography.body.semiBold, color: '#6B7280', fontSize: 12 },
  powerRow: { flexDirection: 'row', alignItems: 'baseline' },
  powerValue: { ...Typography.number.bold, color: C.textDark, fontSize: 36, letterSpacing: -1 },
  powerUnit: { ...Typography.heading.bold, color: C.textDark, fontSize: 17, marginLeft: 4 },
  metricsLine: { ...Typography.body.regular, color: '#4B5563', fontSize: 10 },
  costRateLine: { ...Typography.body.semiBold, color: C.textDark, fontSize: 10 },
  mlPill: {
    alignSelf: 'flex-start',
    backgroundColor: C.lime,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    marginTop: 4,
  },
  mlPillText: { ...Typography.body.bold, color: C.textDark, fontSize: 11 },
  sparkRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 22, marginTop: 6 },
  sparkTrack: { width: 8, height: 22, justifyContent: 'flex-end', backgroundColor: '#F3F4F6', borderRadius: 3, overflow: 'hidden' },
  sparkFill: { width: '100%', backgroundColor: C.lime, borderRadius: 3 },
  sparkCaption: { ...Typography.body.regular, color: '#6B7280', fontSize: 9 },
  heroVisualBox: {
    width: 118,
    height: 126,
    borderRadius: 18,
    backgroundColor: '#F3F4F6',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroVisualEmoji: { fontSize: 42 },
  contextStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  contextStripWarning: { backgroundColor: C.textDark },
  contextStripCritical: { backgroundColor: '#7F1D1D' },
  contextStripText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 11, flex: 1, lineHeight: 15 },
  contextStripArrow: { color: C.lime, fontSize: 18, fontWeight: '700' },

  // Spotlight Card
  spotlightCard: {
    backgroundColor: C.lime,
    borderRadius: 24,
    padding: 18,
    gap: 12,
  },
  spotlightHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 },
  spotlightTitle: { ...Typography.heading.extraBold, color: C.textDark, fontSize: 19, letterSpacing: -0.3 },
  spotlightSubtitle: { ...Typography.body.regular, color: '#263008', fontSize: 11, marginTop: 3 },
  spotlightArrowCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: C.textDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  spotlightArrow: { color: C.lime, fontSize: 15, fontWeight: '700' },
  spotlightPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: 'rgba(10,12,11,0.08)',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 8,
  },
  spotlightPreviewText: { ...Typography.body.bold, color: C.textDark, fontSize: 11, flex: 1 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  stepBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.textDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBtnText: { color: C.lime, fontSize: 15, fontWeight: '700', lineHeight: 17 },
  stepValue: { ...Typography.body.bold, color: C.textDark, fontSize: 11, minWidth: 24, textAlign: 'center' },

  // Grids
  gridRow: { flexDirection: 'row', gap: 12 },
  gridCard: {
    flex: 1,
    backgroundColor: C.surfaceLight,
    borderRadius: 20,
    padding: 16,
    gap: 4,
  },
  gridLabel: { ...Typography.body.semiBold, color: '#6B7280', fontSize: 11 },
  gridValue: { ...Typography.heading.bold, color: C.textDark, fontSize: 18, marginTop: 2 },
  gridSub: { ...Typography.body.regular, color: '#6B7280', fontSize: 10 },
  budgetRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  budgetTrack: { flex: 1, height: 7, backgroundColor: '#E5E7EB', borderRadius: 999, overflow: 'hidden' },
  budgetFill: { height: '100%', borderRadius: 999 },
  budgetPctText: { ...Typography.body.semiBold, color: '#4B5563', fontSize: 10 },
  carbonHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  carbonLeaf: { fontSize: 14 },
  gridCardDark: {
    flex: 1,
    backgroundColor: C.surfaceDark,
    borderRadius: 20,
    padding: 16,
    gap: 4,
  },
  gridHealthTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  gridLabelLight: { ...Typography.body.semiBold, color: C.muted, fontSize: 11 },
  healthDot: { width: 8, height: 8, borderRadius: 4 },
  gridValueLight: { ...Typography.heading.bold, color: C.textLight, fontSize: 18, marginTop: 2 },
  gridMetaLight: { ...Typography.body.regular, color: C.muted, fontSize: 10 },
});
