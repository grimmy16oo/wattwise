import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

import { formatTimestamp, getDeviceStatus, getReadingHistory, getReadingSummary } from '@/services/api';
import { Reading, ReadingSummary } from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { Typography } from '@/constants/typography';
import { getStoredTariff } from '@/services/storage';

const C = { background: '#F5F7F2', surface: '#FFFFFF', green: '#123D32', greenLight: '#E7F0E9', text: '#26352F', muted: '#87918A', border: '#E9EDE7', red: '#D9534F' };

export default function HistoryScreen() {
  const [readings, setReadings] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ReadingSummary | null>(null);
  const [tariff, setTariff] = useState<number | null>(null);

  const fetchHistory = useCallback(async () => {
    const [status, storedTariff] = await Promise.all([getDeviceStatus(), getStoredTariff()]);
    setTariff(storedTariff);
    const deviceId = status.data?.deviceId;
    const [result, summaryResult] = await Promise.all([
      getReadingHistory({ deviceId, source: 'hardware', limit: 100 }),
      deviceId ? getReadingSummary({ deviceId, timezoneOffsetMinutes: new Date().getTimezoneOffset() }) : Promise.resolve({ data: null, error: null }),
    ]);
    if (result.error || status.error || summaryResult.error) setError(result.error || status.error || summaryResult.error);
    else { setReadings(result.data); setSummary(summaryResult.data); setError(null); }
    setLoading(false);
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetchHistory(), 0);
    const timer = setInterval(() => void fetchHistory(), 5000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [fetchHistory]);

  const onRefresh = useCallback(async () => { setRefreshing(true); await fetchHistory(); setRefreshing(false); }, [fetchHistory]);
  const bottomClearance = useFloatingTabBarClearance();
  const latest = readings[readings.length - 1];
  const recentSamples = readings.slice(-11);
  const energyDeltas = recentSamples.slice(1).map((reading, index) => {
    const previous = recentSamples[index];
    const delta = previous ? reading.energy - previous.energy : 0;
    const label = reading.timestamp ? new Date(reading.timestamp).toLocaleTimeString([], { minute: '2-digit', second: '2-digit' }) : `${index + 1}`;
    return { label, value: Math.max(0, delta) };
  });
  const maxEnergy = Math.max(0.000001, ...energyDeltas.map((item) => item.value));
  const totalEnergy = readings.length ? Math.max(0, latest?.energy || 0) : 0;
  const lastTime = formatTimestamp(latest?.timestamp);
  const periodValue = (period: 'daily' | 'monthly') => {
    const item = summary?.[period];
    if (!item?.available || item.energyKwh === null) return '—';
    return `${item.energyKwh.toFixed(4)} kWh`;
  };
  const periodCost = (period: 'daily' | 'monthly') => {
    const item = summary?.[period];
    if (!item?.available || item.energyKwh === null || tariff === null) return null;
    return `BDT ${(item.energyKwh * tariff).toFixed(2)}`;
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
      <StatusBar style="dark" />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.green]} tintColor={C.green} />}>
        <View style={styles.header}>
          <Text style={styles.title}>History & Analytics</Text>
          <Text style={styles.subtitle}>Measurements saved by the WattWise backend</Text>
        </View>

        {error && <View style={styles.errorBox}><Text style={styles.errorText}>Backend unavailable: {error}</Text><Pressable onPress={() => void fetchHistory()}><Text style={styles.retry}>Retry</Text></Pressable></View>}

        <View style={styles.summaryCard}>
          <Text style={styles.eyebrow}>LATEST CUMULATIVE ENERGY</Text>
          <View style={styles.valueRow}><Text style={styles.total}>{latest ? totalEnergy.toFixed(4) : '—'}</Text><Text style={styles.unit}>kWh</Text></View>
          <View style={styles.summaryFooter}>
            <Text style={styles.summaryDetail}>{readings.length} readings loaded</Text>
            <Text style={styles.summaryDetail}>{latest ? `${lastTime.date}, ${lastTime.time}` : 'No timestamp yet'}</Text>
          </View>
        </View>

        <View style={styles.periodCard}>
          <View style={styles.periodHeading}><Text style={styles.sectionTitle}>Consumption</Text><Text style={styles.sectionCaption}>{tariff === null ? 'Tariff not set' : `BDT ${tariff.toFixed(2)} / kWh`}</Text></View>
          <View style={styles.periodGrid}>
            <PeriodSummary label="Today" value={periodValue('daily')} cost={periodCost('daily')} />
            <PeriodSummary label="This month" value={periodValue('monthly')} cost={periodCost('monthly')} />
          </View>
          {summary && (!summary.daily.available || !summary.monthly.available) && <Text style={styles.summaryNote}>A prior meter reading is needed to calculate a period total. Totals are withheld after a meter reset.</Text>}
        </View>

        <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Recent energy change</Text><Text style={styles.sectionCaption}>kWh per sample</Text></View>
        <View style={styles.chartCard}>
          {loading && !readings.length ? <View style={styles.loading}><ActivityIndicator color={C.green} /><Text style={styles.empty}>Loading saved readings…</Text></View> : energyDeltas.length === 0 ? <Text style={styles.empty}>No history yet. Start the ESP32 USB bridge to save the first reading.</Text> : (
            <View style={styles.chart}>
              {energyDeltas.map((item, index) => <View key={`${item.label}-${index}`} style={styles.barColumn}>
                <Text style={styles.barValue}>{item.value.toFixed(5)}</Text>
                <View style={styles.track}><View style={[styles.bar, { height: `${Math.max(5, (item.value / maxEnergy) * 100)}%` }]} /></View>
                <Text style={styles.barLabel}>{item.label}</Text>
              </View>)}
            </View>
          )}
          <Text style={styles.chartNote}>Each bar shows the change in the meter&apos;s cumulative energy counter.</Text>
        </View>

        <View style={styles.sectionRow}><Text style={styles.sectionTitle}>Saved measurements</Text><Text style={styles.sectionCaption}>Newest at bottom</Text></View>
        <View style={styles.recordsCard}>
          {loading && readings.length === 0 ? <View style={styles.loading}><ActivityIndicator color={C.green} /></View> : readings.length === 0 ? <Text style={styles.empty}>No records available.</Text> : readings.slice().reverse().map((item, index) => {
            const time = formatTimestamp(item.timestamp);
            return <View key={item._id || item.sampleId || `${item.timestamp}-${index}`} style={styles.record}>
              <View style={styles.recordMain}>
                <Text style={styles.recordPower}>{item.power.toFixed(1)} W</Text>
                <Text style={styles.recordMeta}>{time.date} · {time.time} · {item.deviceId}</Text>
                <Text style={styles.recordMeta}>{item.voltage.toFixed(1)} V · {item.current.toFixed(3)} A · {item.energy.toFixed(5)} kWh</Text>
              </View>
              <Text style={styles.source}>PZEM</Text>
            </View>;
          })}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function PeriodSummary({ label, value, cost }: { label: string; value: string; cost: string | null }) {
  return <View style={styles.periodItem}><Text style={styles.periodLabel}>{label}</Text><Text style={styles.periodValue}>{value}</Text><Text style={styles.periodCost}>{cost || '—'}</Text></View>;
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.background }, content: { paddingHorizontal: 22, paddingTop: 16, paddingBottom: 35 },
  header: { marginBottom: 20 }, title: { ...Typography.heading.extraBold, color: C.green, fontSize: 25, letterSpacing: -0.6 }, subtitle: { ...Typography.body.regular, color: C.muted, fontSize: 11, marginTop: 5 },
  errorBox: { backgroundColor: '#FCE9E8', borderRadius: 12, padding: 13, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }, errorText: { ...Typography.body.regular, color: C.red, fontSize: 10, flex: 1 }, retry: { ...Typography.body.bold, color: C.red, fontSize: 10, paddingLeft: 10 },
  summaryCard: { backgroundColor: C.green, borderRadius: 20, padding: 19, marginBottom: 24 }, eyebrow: { ...Typography.body.bold, color: '#B6C9BE', fontSize: 9, letterSpacing: 1 }, valueRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 9 }, total: { ...Typography.number.bold, color: '#FFFFFF', fontSize: 38 }, unit: { ...Typography.heading.bold, color: '#B7E36A', fontSize: 14, marginLeft: 7 }, summaryFooter: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 12 }, summaryDetail: { ...Typography.body.regular, color: '#D3E1D8', fontSize: 9 }, cost: { ...Typography.body.regular, color: '#D3E1D8', fontSize: 9, marginTop: 13 },
  periodCard: { backgroundColor: C.surface, borderRadius: 17, borderWidth: 1, borderColor: C.border, padding: 15, marginBottom: 23 }, periodHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 }, periodGrid: { flexDirection: 'row', gap: 12 }, periodItem: { flex: 1, borderRadius: 12, backgroundColor: '#F5F7F2', padding: 12, gap: 5 }, periodLabel: { ...Typography.body.regular, color: C.muted, fontSize: 9 }, periodValue: { ...Typography.heading.bold, color: C.green, fontSize: 15 }, periodCost: { ...Typography.body.semiBold, color: C.text, fontSize: 10 }, summaryNote: { ...Typography.body.regular, color: C.muted, fontSize: 9, lineHeight: 14, marginTop: 11 },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 10 }, sectionTitle: { ...Typography.heading.bold, color: C.green, fontSize: 14 }, sectionCaption: { ...Typography.body.regular, color: C.muted, fontSize: 9 },
  chartCard: { backgroundColor: C.surface, borderRadius: 17, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 23 }, chart: { height: 160, flexDirection: 'row', justifyContent: 'space-between', gap: 3 }, barColumn: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' }, barValue: { ...Typography.body.regular, color: C.muted, fontSize: 7, marginBottom: 4 }, track: { height: 105, width: '74%', backgroundColor: '#F1F4EE', justifyContent: 'flex-end', borderRadius: 5, overflow: 'hidden' }, bar: { backgroundColor: '#7CAF76', width: '100%', borderRadius: 5 }, barLabel: { ...Typography.body.regular, color: C.muted, fontSize: 7, marginTop: 5 }, chartNote: { ...Typography.body.regular, color: C.muted, fontSize: 9, lineHeight: 14, marginTop: 10 }, empty: { ...Typography.body.regular, color: C.muted, fontSize: 10, lineHeight: 16, paddingVertical: 17 }, loading: { paddingVertical: 22, alignItems: 'center', gap: 8 },
  recordsCard: { backgroundColor: C.surface, borderRadius: 17, borderWidth: 1, borderColor: C.border, paddingHorizontal: 14 }, record: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: C.border }, recordMain: { flex: 1, gap: 3 }, recordPower: { ...Typography.heading.bold, color: C.text, fontSize: 13 }, recordMeta: { ...Typography.body.regular, color: C.muted, fontSize: 8 }, source: { ...Typography.body.bold, fontSize: 8, textAlign: 'right', maxWidth: 86, color: C.green },
});
