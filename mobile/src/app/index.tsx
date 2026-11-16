import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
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

import { formatTimestamp, getDeviceStatus, getHealth, getLatestReading, getReadingHistory } from '@/services/api';
import { Reading, DeviceStatus } from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';

const C = {
  background: '#F5F7F2', surface: '#FFFFFF', green: '#123D32', greenLight: '#E7F0E9',
  lime: '#B7E36A', text: '#26352F', muted: '#87918A', border: '#E9EDE7',
  red: '#D9534F',
};

const POLL_INTERVAL_MS = 2000;
const READING_STALE_AFTER_MS = 10000;

export default function HomeScreen() {
  const router = useRouter();
  const { displayName, initials } = useProfile();
  const [reading, setReading] = useState<Reading | null>(null);
  const [history, setHistory] = useState<Reading[]>([]);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [backendError, setBackendError] = useState<string | null>(null);
  const [backendOnline, setBackendOnline] = useState(false);
  const [readingIsStale, setReadingIsStale] = useState(false);
  const refreshInFlight = useRef(false);
  const deviceIdRef = useRef<string | undefined>(undefined);
  const readingTimestampRef = useRef<string | undefined>(undefined);

  const refresh = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const [statusResult, healthResult] = await Promise.all([getDeviceStatus(), getHealth()]);
      if (statusResult.data) {
        setDevice(statusResult.data);
        deviceIdRef.current = statusResult.data.deviceId;
      }
      const deviceId = statusResult.data?.deviceId || deviceIdRef.current;
      const [latestResult, historyResult] = await Promise.all([
        getLatestReading({ deviceId, source: 'hardware' }),
        getReadingHistory({ deviceId, source: 'hardware', limit: 20 }),
      ]);

      setBackendOnline(healthResult.data?.database === 'Connected');
      setBackendError(healthResult.error || statusResult.error || latestResult.error || historyResult.error);
      if (!latestResult.error) {
        if (!latestResult.isEmpty && latestResult.data) {
          setReading(latestResult.data);
          readingTimestampRef.current = latestResult.data.timestamp;
        } else {
          setReading(null);
          readingTimestampRef.current = undefined;
        }
      }
      setReadingIsStale(Boolean(readingTimestampRef.current &&
        Date.now() - Date.parse(readingTimestampRef.current) > READING_STALE_AFTER_MS));
      if (!historyResult.error) setHistory(historyResult.data);
    } finally {
      setLoading(false);
      refreshInFlight.current = false;
    }
  }, []);

  useEffect(() => {
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      await refresh();
      if (!disposed) timer = setTimeout(poll, POLL_INTERVAL_MS);
    };
    void poll();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
    };
  }, [refresh]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await refresh();
    setRefreshing(false);
  }, [refresh]);

  const connected = device?.deviceConnected === true;
  const hardware = reading?.source === 'hardware';
  const pzemOnline = connected && device?.pzemConnected === true && !readingIsStale;
  const latestTime = useMemo(() => formatTimestamp(reading?.timestamp), [reading?.timestamp]);
  const bars = history.slice(-10);
  const maxPower = Math.max(1, ...bars.map((item) => item.power));
  const bottomClearance = useFloatingTabBarClearance();

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.green]} tintColor={C.green} />}
      >
        <View style={styles.header}>
          <View>
            <Text style={styles.brand}>WattWise<Text style={styles.brandDot}>.</Text></Text>
            <Text style={styles.greeting}>Energy overview</Text>
          </View>
          <Pressable onPress={() => router.push('/profile')} style={styles.profile} accessibilityRole="button" accessibilityLabel={`View Profile for ${displayName}`}>
            <Text style={styles.profileText}>{initials}</Text>
          </Pressable>
        </View>

        <View style={styles.statusCard}>
          <StatusItem label="ESP32" value={connected ? 'Online' : 'Offline'} online={connected} />
          <StatusItem label="PZEM" value={!connected ? 'Offline' : pzemOnline ? 'Responding' : readingIsStale ? 'No recent data' : 'Waiting'} online={pzemOnline} />
          <StatusItem label="Backend" value={backendOnline ? 'Online' : 'Offline'} online={backendOnline} />
        </View>

        {readingIsStale && <Text style={styles.staleText}>Latest sensor reading is stale · {latestTime.date}, {latestTime.time}</Text>}

        {backendError && (
          <View style={styles.errorRow}>
            <Text style={styles.errorText}>Unable to refresh readings</Text>
            <Pressable onPress={() => void refresh()} accessibilityRole="button"><Text style={styles.retryText}>Retry</Text></Pressable>
          </View>
        )}

        <View style={styles.powerCard}>
          <View style={styles.cardHeadingRow}>
            <Text style={styles.powerLabel}>CURRENT POWER</Text>
            {hardware ? (
              <View style={styles.hardwarePill}><Text style={styles.hardwarePillText}>HARDWARE</Text></View>
            ) : null}
          </View>

          {loading && !reading ? (
            <View style={styles.loading}><ActivityIndicator color={C.lime} /></View>
          ) : (
            <>
              <View style={styles.powerRow}>
                <Text style={styles.powerValue}>{reading ? reading.power.toFixed(1) : '—'}</Text>
                <Text style={styles.powerUnit}>W</Text>
              </View>
              <View style={styles.divider} />
              <View style={styles.metricsGrid}>
                <Metric label="Voltage" value={reading ? `${reading.voltage.toFixed(1)} V` : '—'} />
                <Metric label="Current" value={reading ? `${reading.current.toFixed(3)} A` : '—'} />
                <Metric label="Energy" value={reading ? `${reading.energy.toFixed(4)} kWh` : '—'} />
                <Metric label="Frequency" value={reading?.frequency !== undefined ? `${reading.frequency.toFixed(1)} Hz` : '—'} />
                <Metric label="Power factor" value={reading ? reading.powerFactor.toFixed(2) : '—'} />
              </View>
              <Text style={styles.timestamp}>Last reading: {reading ? `${latestTime.date}, ${latestTime.time}` : 'No readings yet'}</Text>
            </>
          )}
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent power</Text>
          <Text style={styles.sectionMeta}>W</Text>
        </View>
        <View style={styles.chartCard}>
          {loading && !bars.length ? (
            <View style={styles.chartLoading}><ActivityIndicator color={C.green} /></View>
          ) : bars.length === 0 ? (
            <Text style={styles.emptyText}>No readings available yet.</Text>
          ) : (
            <View style={styles.chart}>
              {bars.map((item, index) => {
                const time = item.timestamp
                  ? new Date(item.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' })
                  : `${index + 1}`;
                return (
                  <View key={item._id || item.sampleId || `${time}-${index}`} style={styles.barColumn}>
                    <Text style={styles.barValue}>{item.power.toFixed(0)}</Text>
                    <View style={styles.barTrack}>
                      <View style={[styles.bar, { height: `${Math.max(5, (item.power / maxPower) * 100)}%` }]} />
                    </View>
                    <Text style={styles.barTime}>{time}</Text>
                  </View>
                );
              })}
            </View>
          )}
          {bars.length > 0 && <Text style={styles.chartFootnote}>Latest {bars.length} readings</Text>}
        </View>

        <Pressable onPress={() => router.push('/history')} style={styles.historyButton} accessibilityRole="button">
          <Text style={styles.historyButtonText}>View historical consumption  →</Text>
        </Pressable>
      </ScrollView>
    </SafeAreaView>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metric}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function StatusItem({ label, value, online }: { label: string; value: string; online: boolean }) {
  return (
    <View style={styles.statusItem}>
      <View style={styles.statusLabelRow}>
        <View style={[styles.statusDot, { backgroundColor: online ? C.green : C.muted }]} />
        <Text style={styles.statusLabel}>{label}</Text>
      </View>
      <Text style={styles.statusValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.background },
  content: { paddingHorizontal: 22, paddingTop: 12, paddingBottom: 35 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 18 },
  brand: { ...Typography.heading.extraBold, fontSize: 27, color: C.green, letterSpacing: -1 },
  brandDot: { color: '#9ACB4D' },
  greeting: { ...Typography.body.regular, color: C.muted, fontSize: 13, marginTop: 3 },
  profile: { height: 42, width: 42, borderRadius: 15, backgroundColor: C.greenLight, justifyContent: 'center', alignItems: 'center' },
  profileText: { ...Typography.heading.bold, fontSize: 15, color: C.green },
  statusCard: { flexDirection: 'row', justifyContent: 'space-between', backgroundColor: C.surface, borderRadius: 15, borderWidth: 1, borderColor: C.border, padding: 13, marginBottom: 16 },
  statusItem: { flex: 1, alignItems: 'center', gap: 5 },
  statusLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  statusDot: { width: 7, height: 7, borderRadius: 4 },
  statusLabel: { ...Typography.body.regular, color: C.muted, fontSize: 9 },
  statusValue: { ...Typography.body.semiBold, color: C.text, fontSize: 10 },
  staleText: { ...Typography.body.semiBold, color: '#9B5D00', fontSize: 9, marginTop: -8, marginBottom: 12 },
  errorRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, backgroundColor: '#FCE9E8', marginBottom: 14 },
  errorText: { ...Typography.body.regular, color: C.red, fontSize: 10 },
  retryText: { ...Typography.body.bold, color: C.red, fontSize: 10, paddingLeft: 12 },
  powerCard: { backgroundColor: C.green, borderRadius: 22, padding: 20, marginBottom: 24 },
  cardHeadingRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  powerLabel: { ...Typography.body.bold, color: '#B6C9BE', fontSize: 10, letterSpacing: 1 },
  hardwarePill: { backgroundColor: '#345B4D', borderRadius: 20, paddingHorizontal: 9, paddingVertical: 5 },
  hardwarePillText: { ...Typography.body.bold, color: '#D9E9DE', fontSize: 8, letterSpacing: 0.5 },
  powerRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 14 },
  powerValue: { ...Typography.number.bold, color: '#FFFFFF', fontSize: 52, letterSpacing: -2 },
  powerUnit: { ...Typography.heading.bold, color: C.lime, fontSize: 17, marginLeft: 7 },
  loading: { alignItems: 'center', paddingVertical: 32 },
  divider: { height: 1, backgroundColor: '#45665A', marginVertical: 17 },
  metricsGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  metric: { width: '48%', gap: 5, marginBottom: 11 },
  metricLabel: { ...Typography.body.regular, color: '#B6C9BE', fontSize: 9 },
  metricValue: { ...Typography.body.bold, color: '#FFFFFF', fontSize: 13 },
  timestamp: { ...Typography.body.regular, color: '#B6C9BE', fontSize: 9, marginTop: 3 },
  sectionHeader: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 },
  sectionTitle: { ...Typography.heading.bold, color: C.green, fontSize: 15 },
  sectionMeta: { ...Typography.body.regular, color: C.muted, fontSize: 9 },
  chartCard: { backgroundColor: C.surface, borderRadius: 18, borderWidth: 1, borderColor: C.border, padding: 15, marginBottom: 17 },
  chart: { height: 155, flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between', gap: 5 },
  barColumn: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  barValue: { ...Typography.body.semiBold, color: C.muted, fontSize: 8, marginBottom: 4 },
  barTrack: { height: 104, width: '72%', justifyContent: 'flex-end', backgroundColor: '#F1F4EE', borderRadius: 6, overflow: 'hidden' },
  bar: { width: '100%', backgroundColor: '#7CAF76', borderRadius: 5 },
  barTime: { ...Typography.body.regular, color: C.muted, fontSize: 7, marginTop: 5 },
  chartFootnote: { ...Typography.body.regular, color: C.muted, fontSize: 9, marginTop: 11 },
  chartLoading: { height: 150, alignItems: 'center', justifyContent: 'center' },
  emptyText: { ...Typography.body.regular, color: C.muted, fontSize: 11, lineHeight: 17, paddingVertical: 15 },
  historyButton: { backgroundColor: C.greenLight, borderRadius: 13, paddingVertical: 14, alignItems: 'center' },
  historyButtonText: { ...Typography.body.bold, color: C.green, fontSize: 11 },
});
