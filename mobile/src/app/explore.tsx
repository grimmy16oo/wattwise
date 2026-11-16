import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';

import { formatTimestamp, getDeviceStatus, getLatestReading } from '@/services/api';
import { DeviceStatus, Reading } from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { Typography } from '@/constants/typography';

const C = { background: '#F5F7F2', surface: '#FFFFFF', green: '#123D32', greenLight: '#E7F0E9', text: '#26352F', muted: '#87918A', border: '#E9EDE7', red: '#D9534F' };

export default function LiveScreen() {
  const [reading, setReading] = useState<Reading | null>(null);
  const [device, setDevice] = useState<DeviceStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [samples, setSamples] = useState<Reading[]>([]);
  const fetch = useCallback(async () => {
    const status = await getDeviceStatus();
    const latest = await getLatestReading({ deviceId: status.data?.deviceId, source: 'hardware' });
    setError(latest.error || status.error);
    if (!latest.error && !latest.isEmpty && latest.data) {
      setReading(latest.data);
      setSamples((current) => current[current.length - 1]?.sampleId === latest.data?.sampleId ? current : [...current.slice(-19), latest.data!]);
    } else if (latest.isEmpty) setReading(null);
    if (status.data) setDevice(status.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetch(), 0);
    const timer = setInterval(() => void fetch(), 2000);
    return () => { clearTimeout(initial); clearInterval(timer); };
  }, [fetch]);

  const onRefresh = useCallback(async () => { setRefreshing(true); await fetch(); setRefreshing(false); }, [fetch]);
  const connected = device?.deviceConnected === true;
  const isHardware = connected && device?.pzemConnected === true && reading?.source === 'hardware';
  const time = formatTimestamp(reading?.timestamp);
  const maxPower = Math.max(1, ...samples.map((sample) => sample.power));
  const bottomClearance = useFloatingTabBarClearance();

  return <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
    <StatusBar style="dark" />
    <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.content, { paddingBottom: bottomClearance }]} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[C.green]} tintColor={C.green} />}>
      <Text style={styles.title}>Live Monitoring</Text>
      <Text style={styles.subtitle}>ESP32 USB serial â†’ WattWise backend</Text>
      <View style={styles.deviceCard}>
        <View style={[styles.dot, { backgroundColor: connected ? C.green : C.red }]} />
        <View style={styles.deviceText}><Text style={styles.deviceName}>{isHardware ? 'PZEM RESPONDING' : connected ? 'WAITING FOR PZEM' : 'DEVICE DISCONNECTED'}</Text><Text style={styles.deviceId}>{device?.deviceId || reading?.deviceId || 'â€”'}</Text></View>
      </View>
      {error && <View style={styles.errorBox}><Text style={styles.error}>{error}</Text><Pressable onPress={() => void fetch()}><Text style={styles.retry}>Retry</Text></Pressable></View>}
      <View style={styles.sensorCard}>
        <Text style={styles.cardLabel}>PZEM-004T V3.0</Text>
        <Text style={[styles.sensorStatus, { color: device?.pzemConnected ? C.green : C.red }]}>{device?.pzemConnected ? 'Serial measurements available' : device?.error || 'Not connected'}</Text>
        <Text style={styles.usbStatus}>ESP32 USB: {connected ? 'Connected' : 'Disconnected'}</Text>
      </View>
      <View style={styles.powerCard}>
        <Text style={styles.cardLabel}>INSTANTANEOUS POWER</Text>
        {loading && !reading ? <View style={styles.loading}><ActivityIndicator color={C.green} /><Text style={styles.body}>Waiting for a saved readingâ€¦</Text></View> : <>
          <View style={styles.valueRow}><Text style={styles.power}>{reading ? reading.power.toFixed(1) : 'â€”'}</Text><Text style={styles.unit}>W</Text></View>
          <View style={styles.grid}>
            <Value label="Voltage" value={reading ? `${reading.voltage.toFixed(1)} V` : 'â€”'} />
            <Value label="Current" value={reading ? `${reading.current.toFixed(3)} A` : 'â€”'} />
            <Value label="Energy" value={reading ? `${reading.energy.toFixed(5)} kWh` : 'â€”'} />
            <Value label="Frequency" value={reading?.frequency !== undefined ? `${reading.frequency.toFixed(1)} Hz` : 'â€”'} />
            <Value label="Power factor" value={reading ? reading.powerFactor.toFixed(2) : 'â€”'} />
          </View>
          <Text style={styles.timestamp}>Last received {reading ? `${time.date} Â· ${time.time}` : 'no readings yet'}</Text>
          <Text style={styles.source}>Source: {isHardware ? 'PZEM-004T V3.0' : 'No current sensor reading'}</Text>
        </>}
      </View>
      <Text style={styles.sectionTitle}>Live power samples</Text>
      <View style={styles.chartCard}>
        {samples.length ? <View style={styles.chart}>{samples.slice(-12).map((sample, index) => <View key={sample.sampleId || `${sample.timestamp}-${index}`} style={styles.barColumn}><View style={styles.track}><View style={[styles.bar, { height: `${Math.max(5, sample.power / maxPower * 100)}%` }]} /></View><Text style={styles.barLabel}>{sample.power.toFixed(0)}</Text></View>)}</View> : <Text style={styles.body}>No readings have reached the backend.</Text>}
      </View>
    </ScrollView>
  </SafeAreaView>;
}

function Value({ label, value }: { label: string; value: string }) { return <View style={styles.valueCell}><Text style={styles.valueLabel}>{label}</Text><Text style={styles.valueText}>{value}</Text></View>; }

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.background }, content: { paddingHorizontal: 22, paddingTop: 17, paddingBottom: 35 },
  title: { ...Typography.heading.extraBold, color: C.green, fontSize: 25 }, subtitle: { ...Typography.body.regular, color: C.muted, fontSize: 11, marginTop: 4, marginBottom: 18 },
  deviceCard: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: C.surface, borderRadius: 15, borderWidth: 1, borderColor: C.border, padding: 14, marginBottom: 12 }, dot: { width: 9, height: 9, borderRadius: 5 }, deviceText: { flex: 1 }, deviceName: { ...Typography.heading.bold, color: C.green, fontSize: 11 }, deviceId: { ...Typography.body.regular, color: C.muted, fontSize: 9, marginTop: 3 },
  errorBox: { backgroundColor: '#FCE9E8', borderRadius: 10, padding: 11, marginBottom: 12, flexDirection: 'row', justifyContent: 'space-between' }, error: { ...Typography.body.regular, color: C.red, fontSize: 9, flex: 1 }, retry: { ...Typography.body.bold, color: C.red, fontSize: 9, marginLeft: 8 },
  sensorCard: { backgroundColor: C.greenLight, borderRadius: 14, padding: 14, marginBottom: 14 }, cardLabel: { ...Typography.body.bold, color: C.muted, fontSize: 9, letterSpacing: 0.8 }, sensorStatus: { ...Typography.body.bold, fontSize: 11, marginTop: 7 }, usbStatus: { ...Typography.body.regular, color: C.text, fontSize: 9, marginTop: 5 },
  powerCard: { backgroundColor: C.surface, borderRadius: 20, borderWidth: 1, borderColor: C.border, padding: 18, marginBottom: 22 }, valueRow: { flexDirection: 'row', alignItems: 'baseline', marginTop: 9 }, power: { ...Typography.number.bold, color: C.green, fontSize: 46 }, unit: { ...Typography.heading.bold, color: C.muted, fontSize: 15, marginLeft: 6 }, grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 14, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12 }, valueCell: { width: '50%', marginBottom: 11 }, valueLabel: { ...Typography.body.regular, color: C.muted, fontSize: 9 }, valueText: { ...Typography.body.bold, color: C.text, fontSize: 12, marginTop: 3 }, timestamp: { ...Typography.body.regular, color: C.muted, fontSize: 9, marginTop: 2 }, source: { ...Typography.body.bold, color: C.green, fontSize: 9, marginTop: 8 }, loading: { alignItems: 'center', padding: 20, gap: 8 }, body: { ...Typography.body.regular, color: C.muted, fontSize: 10 },
  sectionTitle: { ...Typography.heading.bold, color: C.green, fontSize: 14, marginBottom: 10 }, chartCard: { backgroundColor: C.surface, borderRadius: 16, borderWidth: 1, borderColor: C.border, padding: 14 }, chart: { height: 115, flexDirection: 'row', alignItems: 'stretch', justifyContent: 'space-between', gap: 5 }, barColumn: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' }, track: { width: '72%', height: 90, backgroundColor: '#F1F4EE', borderRadius: 5, justifyContent: 'flex-end', overflow: 'hidden' }, bar: { width: '100%', backgroundColor: '#7CAF76', borderRadius: 5 }, barLabel: { ...Typography.body.regular, color: C.muted, fontSize: 7, marginTop: 4 },
});
