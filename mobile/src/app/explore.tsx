import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  ImageSourcePropType,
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

import {
  formatTimestamp,
  getApplianceModelStatus,
  getDeviceStatus,
  getLatestAppliancePrediction,
  getLatestReading,
} from '@/services/api';
import {
  AppliancePrediction,
  DeviceStatus,
  ModelStatus,
  Reading,
} from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { NotificationBellButton } from '@/components/notification-bell';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';

const C = {
  bg: '#000000',
  nodeDark: '#111111',
  surfaceDark: '#151716',
  surfaceLight: '#FFFFFF',
  violet: '#7F3AED',
  lime: '#C6FF34',
  textLight: '#FFFFFF',
  textDark: '#000000',
  muted: '#8E939B',
  idlePill: '#26292E',
  red: '#EF4444',
};

export default function LiveScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { initials, avatarUri } = useProfile();

  const [reading, setReading] = useState<Reading | null>(null);
  const [samples, setSamples] = useState<Reading[]>([]);
  const [chartMode, setChartMode] = useState<'power' | 'voltage'>('power');
  const [paused, setPaused] = useState(false);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [prediction, setPrediction] = useState<AppliancePrediction | null>(null);
  const [modelStatus, setModelStatus] = useState<ModelStatus | null>(null);
  const [activeRuntime, setActiveRuntime] = useState<{ key: string; startedAt: number } | null>(null);
  const [lastSyncTime, setLastSyncTime] = useState<string>('—');

  const fetchData = useCallback(async () => {
    const status = await getDeviceStatus();
    const deviceId = status.data?.deviceId;
    const [latest, predRes, modelRes] = await Promise.all([
      getLatestReading({ deviceId, source: 'hardware' }),
      getLatestAppliancePrediction(deviceId),
      getApplianceModelStatus(),
    ]);
    setError(latest.error || status.error);
    if (!latest.error && !latest.isEmpty && latest.data) {
      setReading(latest.data);
      setLastSyncTime(formatTimestamp(new Date().toISOString()).time);
      setSamples((prev) => {
        const last = prev[prev.length - 1];
        if (last && last.sampleId && last.sampleId === latest.data?.sampleId) return prev;
        return [...prev.slice(-29), latest.data!];
      });
      const appKey = latest.data.predictedAppliance;
      if (appKey && appKey !== 'idle') {
        setActiveRuntime((prev) =>
          prev && prev.key === appKey ? prev : { key: appKey, startedAt: Date.now() }
        );
      } else {
        setActiveRuntime(null);
      }
    } else if (latest.isEmpty) {
      setReading(null);
    }
    if (status.data) setDevice(status.data);
    if (modelRes.data) setModelStatus(modelRes.data);
    if (!predRes.error) setPrediction(predRes.isEmpty ? null : predRes.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetchData(), 0);
    if (paused) return () => clearTimeout(initial);
    const timer = setInterval(() => void fetchData(), 2000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchData, paused]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
  }, [fetchData]);

  const connected = device?.deviceConnected === true;
  const apparentVa = reading ? (reading.voltage * reading.current).toFixed(1) : '0.0';

  const fanItem = prediction?.appliances?.fan;
  const glueItem = prediction?.appliances?.glue_gun;
  const bulbItem = prediction?.appliances?.bulb;

  const formatRuntime = (key: string) => {
    if (!activeRuntime || activeRuntime.key !== key) return undefined;
    const sec = Math.max(1, Math.floor((Date.now() - activeRuntime.startedAt) / 1000));
    return sec >= 60 ? `${Math.floor(sec / 60)}m` : `${sec}s`;
  };

  const chartValues = samples.map((s) => (chartMode === 'power' ? s.power : s.voltage));
  const chartMin = chartMode === 'power' ? 0 : Math.min(200, ...(chartValues.length ? chartValues : [220]));
  const chartMax = chartMode === 'power' ? Math.max(1, ...chartValues) : Math.max(250, ...(chartValues.length ? chartValues : [240]));
  const chartSpan = Math.max(1, chartMax - chartMin);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar style="light" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance + 36 }]}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.lime]} tintColor={C.lime} />
        }
      >
        {/* Top Bar */}
        <View style={styles.topBar}>
          <Pressable onPress={() => router.back()} style={styles.iconCircleDark}>
            <Text style={styles.backArrow}>←</Text>
          </Pressable>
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

        <Text style={styles.bigTitle}>Devices &{'\n'}Live Node</Text>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={() => void fetchData()}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {/* 1. Node Status Card (#111111) */}
        <View style={styles.nodeCard}>
          <View style={styles.nodeTop}>
            <View>
              <Text style={styles.nodeName}>{device?.deviceId || 'wattwise-esp32'}</Text>
              <Text style={styles.nodeSub}>PZEM-004T V3.0 · LAN mDNS</Text>
            </View>
            <View style={[styles.statusPill, { backgroundColor: connected ? C.lime : C.idlePill }]}>
              <Text style={[styles.statusPillText, { color: connected ? C.textDark : C.muted }]}>
                • {connected ? 'Online' : 'Offline'}
              </Text>
            </View>
          </View>
          <Text style={styles.nodeMeta}>
            {paused ? 'Polling Paused' : '2s Polling'} · {reading?.sampleId ? `Sample #${reading.sampleId.slice(-6)}` : 'Waiting for sample'}
          </Text>
        </View>

        {/* 2. Live Sensor Metrics Card (#FFFFFF) */}
        <View style={styles.whiteCard}>
          <Text style={styles.cardTitle}>Live Sensor Metrics</Text>
          {loading && !reading ? (
            <ActivityIndicator color={C.textDark} style={{ marginVertical: 18 }} />
          ) : (
            <View style={styles.metricsGrid}>
              <MetricCell label="Voltage" value={reading ? `${reading.voltage.toFixed(1)} V` : '—'} />
              <MetricCell label="Current" value={reading ? `${reading.current.toFixed(2)} A` : '—'} />
              <MetricCell
                label="Active Power"
                value={reading ? `${reading.power.toFixed(1)} W` : '—'}
                highlight
              />
              <MetricCell label="Power Factor" value={reading ? `${reading.powerFactor.toFixed(2)} PF` : '—'} />
              <MetricCell label="Frequency" value={reading?.frequency ? `${reading.frequency.toFixed(2)} Hz` : '50.00 Hz'} />
              <MetricCell label="Apparent" value={reading ? `${apparentVa} VA` : '—'} />
            </View>
          )}
        </View>

        {/* 3. Live Power Sparkline / Waveform Card (Violet #7F3AED) */}
        <View style={styles.violetCard}>
          <View style={styles.waveformHeader}>
            <View>
              <Text style={styles.waveformTitle}>
                Live {chartMode === 'power' ? 'Power' : 'Voltage'} Waveform
              </Text>
              <Text style={styles.waveformSub}>Last {samples.length || 0} samples (~60s rolling)</Text>
            </View>
            <View style={styles.modeToggle}>
              <Pressable
                onPress={() => setChartMode('power')}
                style={[styles.modePill, chartMode === 'power' && styles.modePillActive]}
              >
                <Text style={[styles.modePillText, chartMode === 'power' && { color: C.textDark }]}>W</Text>
              </Pressable>
              <Pressable
                onPress={() => setChartMode('voltage')}
                style={[styles.modePill, chartMode === 'voltage' && styles.modePillActive]}
              >
                <Text style={[styles.modePillText, chartMode === 'voltage' && { color: C.textDark }]}>V</Text>
              </Pressable>
            </View>
          </View>

          {samples.length === 0 ? (
            <Text style={styles.waveformEmpty}>Waiting for live telemetry stream...</Text>
          ) : (
            <View style={styles.waveformRow}>
              {chartValues.slice(-24).map((val, idx) => {
                const pct = Math.max(12, Math.min(100, ((val - chartMin) / chartSpan) * 100));
                const isLatest = idx === Math.min(chartValues.length, 24) - 1;
                return (
                  <View key={idx} style={styles.waveTrack}>
                    <View
                      style={[
                        styles.waveBar,
                        {
                          height: `${pct}%`,
                          backgroundColor: isLatest ? C.lime : 'rgba(255,255,255,0.85)',
                        },
                      ]}
                    />
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* 4. Monitored Appliances Card (#151716) */}
        <View style={styles.darkCard}>
          <Text style={styles.darkCardTitle}>Monitored Appliances</Text>
          <Text style={styles.darkCardSub}>NILM Trained Profiles (3)</Text>

          <View style={styles.applianceList}>
            <ApplianceProfileRow
              image={require('../assets/images/tabIcons/fan.png')}
              name="Electric Fan"
              spec="10–20 W · Inductive"
              detected={Boolean(fanItem?.detected)}
              probability={fanItem?.probability}
              estPowerW={fanItem?.estimated_power_w}
              runtime={formatRuntime('electric_fan')}
            />
            <ApplianceProfileRow
              image={require('../assets/images/tabIcons/glue gun.png')}
              name="Electric Glue Gun"
              spec="20–40 W · Cycling"
              detected={Boolean(glueItem?.detected)}
              probability={glueItem?.probability}
              estPowerW={glueItem?.estimated_power_w}
              runtime={formatRuntime('glue_gun')}
            />
            <ApplianceProfileRow
              image={require('../assets/images/tabIcons/bulb.png')}
              name="LED Bulb"
              spec="~5 W · Lighting"
              detected={Boolean(bulbItem?.detected)}
              probability={bulbItem?.probability}
              estPowerW={bulbItem?.estimated_power_w}
              runtime={formatRuntime('led_bulb')}
            />
          </View>
        </View>

        {/* 5. ML Engine Status Card */}
        <View style={styles.mlCard}>
          <View style={styles.mlTop}>
            <View>
              <Text style={styles.mlTitle}>
                ML Engine: {modelStatus?.selectedModel || 'RandomForest'} v{modelStatus?.modelVersion || '1.0.0'}
              </Text>
              <Text style={styles.mlMeta}>Last sync: {lastSyncTime}</Text>
            </View>
            <Text style={[styles.mlStatus, { color: modelStatus?.online ? C.lime : C.muted }]}>
              • {modelStatus?.online ? 'Active' : 'Offline'}
            </Text>
          </View>

          <View style={styles.mlActions}>
            <Pressable
              onPress={() => setPaused((p) => !p)}
              style={styles.mlBtnDark}
            >
              <Text style={styles.mlBtnLightText}>
                {paused ? 'Resume Polling' : 'Pause Polling'}
              </Text>
            </Pressable>
            <Pressable
              onPress={() => void fetchData()}
              style={styles.mlBtnLime}
            >
              <Text style={styles.mlBtnDarkText}>Force Sync</Text>
            </Pressable>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function MetricCell({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <View style={[styles.metricCell, highlight && styles.metricCellHighlight]}>
      <Text style={[styles.metricLabel, highlight && { color: C.violet }]}>{label}</Text>
      <Text style={[styles.metricValue, highlight && { color: C.textDark }]}>{value}</Text>
    </View>
  );
}

function ApplianceProfileRow({
  image,
  name,
  spec,
  detected,
  probability,
  estPowerW,
  runtime,
}: {
  image: ImageSourcePropType;
  name: string;
  spec: string;
  detected: boolean;
  probability?: number;
  estPowerW?: number;
  runtime?: string;
}) {
  const details = [
    typeof probability === 'number' ? `RUNNING ${Math.round(probability * 100)}%` : 'RUNNING',
    runtime,
    typeof estPowerW === 'number' && estPowerW > 0 ? `${Math.round(estPowerW)} W` : undefined,
  ].filter(Boolean).join(' · ');

  return (
    <View style={styles.applianceRow}>
      <View style={styles.applianceLeft}>
        <View style={styles.thumbBox}>
          <Image source={image} style={{ width: 30, height: 30 }} resizeMode="contain" />
        </View>
        <View>
          <Text style={styles.applianceName}>{name}</Text>
          <Text style={styles.applianceSpec}>{spec}</Text>
        </View>
      </View>
      <View style={[styles.applianceBadge, detected ? styles.applianceBadgeActive : styles.applianceBadgeIdle]}>
        <Text style={[styles.applianceBadgeText, detected ? { color: C.textDark } : { color: C.muted }]}>
          {detected ? details : 'IDLE'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 16 },
  topBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  topRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconCircleDark: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: C.surfaceDark,
    alignItems: 'center',
    justifyContent: 'center',
  },
  backArrow: { color: C.textLight, fontSize: 18 },
  bellIcon: { fontSize: 15 },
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
  bigTitle: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 28, lineHeight: 33, letterSpacing: -0.5 },

  errorBox: {
    backgroundColor: '#2A1215',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  errorText: { ...Typography.body.regular, color: '#FCA5A5', fontSize: 11, flex: 1 },
  retryText: { ...Typography.body.bold, color: C.lime, fontSize: 11 },

  // 1. Node Status Card
  nodeCard: {
    backgroundColor: C.nodeDark,
    borderRadius: 22,
    padding: 20,
    gap: 12,
  },
  nodeTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  nodeName: { ...Typography.heading.bold, color: C.textLight, fontSize: 18 },
  nodeSub: { ...Typography.body.regular, color: C.muted, fontSize: 11, marginTop: 2 },
  statusPill: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 999 },
  statusPillText: { ...Typography.body.bold, fontSize: 11 },
  nodeMeta: { ...Typography.body.regular, color: C.muted, fontSize: 11 },

  // 2. White Metrics Card
  whiteCard: {
    backgroundColor: C.surfaceLight,
    borderRadius: 24,
    padding: 20,
    gap: 10,
  },
  cardTitle: { ...Typography.heading.bold, color: C.textDark, fontSize: 16 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metricCell: {
    width: '31%',
    backgroundColor: '#F6F7F6',
    borderRadius: 14,
    padding: 10,
    gap: 3,
  },
  metricCellHighlight: {
    backgroundColor: C.lime,
  },
  metricLabel: { ...Typography.body.semiBold, color: '#6B7280', fontSize: 10 },
  metricValue: { ...Typography.heading.bold, color: C.textDark, fontSize: 15 },

  // 3. Violet Waveform Card
  violetCard: {
    backgroundColor: C.violet,
    borderRadius: 24,
    padding: 20,
    gap: 14,
  },
  waveformHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  waveformTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 16 },
  waveformSub: { ...Typography.body.regular, color: '#EDE9FE', fontSize: 11, marginTop: 2 },
  modeToggle: { flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.22)', borderRadius: 999, padding: 3 },
  modePill: { paddingHorizontal: 11, paddingVertical: 5, borderRadius: 999 },
  modePillActive: { backgroundColor: C.lime },
  modePillText: { ...Typography.body.bold, color: C.textLight, fontSize: 11 },
  waveformEmpty: { ...Typography.body.regular, color: '#EDE9FE', fontSize: 12, paddingVertical: 20 },
  waveformRow: { height: 76, flexDirection: 'row', alignItems: 'flex-end', gap: 4 },
  waveTrack: { flex: 1, height: '100%', justifyContent: 'flex-end' },
  waveBar: { width: '100%', borderRadius: 4 },

  // 4. Dark Appliances Card
  darkCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 24,
    padding: 20,
    gap: 6,
  },
  darkCardTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 16 },
  darkCardSub: { ...Typography.body.regular, color: C.muted, fontSize: 11, marginBottom: 8 },
  applianceList: { gap: 14 },
  applianceRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  applianceLeft: { flexDirection: 'row', alignItems: 'center', gap: 12, flex: 1 },
  thumbBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  applianceName: { ...Typography.body.bold, color: C.textLight, fontSize: 13 },
  applianceSpec: { ...Typography.body.regular, color: C.muted, fontSize: 10 },
  applianceBadge: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999 },
  applianceBadgeActive: { backgroundColor: C.lime },
  applianceBadgeIdle: { backgroundColor: C.idlePill },
  applianceBadgeText: { ...Typography.body.bold, fontSize: 10 },

  // 5. ML Engine Card
  mlCard: {
    backgroundColor: C.nodeDark,
    borderRadius: 22,
    padding: 18,
    gap: 14,
  },
  mlTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  mlTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 14 },
  mlMeta: { ...Typography.body.regular, color: C.muted, fontSize: 10, marginTop: 2 },
  mlStatus: { ...Typography.body.bold, fontSize: 11 },
  mlActions: { flexDirection: 'row', gap: 10 },
  mlBtnDark: {
    flex: 1,
    backgroundColor: C.idlePill,
    paddingVertical: 11,
    borderRadius: 999,
    alignItems: 'center',
  },
  mlBtnLightText: { ...Typography.body.bold, color: C.textLight, fontSize: 12 },
  mlBtnLime: {
    flex: 1,
    backgroundColor: C.lime,
    paddingVertical: 11,
    borderRadius: 999,
    alignItems: 'center',
  },
  mlBtnDarkText: { ...Typography.body.bold, color: C.textDark, fontSize: 12 },
});
