import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

import {
  exportReadingsCsv,
  formatTimestamp,
  getDeviceStatus,
  getReadingHistory,
  getReadingSummary,
} from '@/services/api';
import { Reading, ReadingSummary } from '@/services/types';
import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { NotificationBellButton } from '@/components/notification-bell';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';
import {
  DEFAULT_MONTHLY_BUDGET,
  getStoredMonthlyBudget,
  getStoredTariff,
} from '@/services/storage';

const C = {
  bg: '#000000',
  surfaceDark: '#151716',
  surfaceLight: '#FFFFFF',
  violet: '#7F3AED',
  lime: '#C6FF34',
  mintBg: '#7F3AED',
  mintText: '#FFFFFF',
  textLight: '#FFFFFF',
  textDark: '#000000',
  muted: '#8E939B',
  red: '#EF4444',
  amber: '#F59E0B',
};

type PeriodTab = 'Day' | 'Week' | 'Month' | 'Year';
type ApplianceFilter = 'All' | 'LED Bulb' | 'Electric Fan' | 'Glue Gun' | 'Standby';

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

function formatApplianceLabel(key?: string | null): string {
  if (!key || key === 'unknown') return 'Unclassified / Standby';
  if (key === 'idle') return 'Standby';
  if (key === 'led_bulb') return 'LED Bulb';
  if (key === 'electric_fan') return 'Electric Fan';
  if (key === 'glue_gun') return 'Glue Gun';
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatReadingTag(key?: string | null): string {
  if (!key || key === 'unknown') return 'Unclassified';
  if (key === 'idle') return 'Standby';
  if (key === 'led_bulb') return 'LED Bulb';
  if (key === 'electric_fan') return 'Electric Fan';
  if (key === 'glue_gun') return 'Glue Gun';
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const APPLIANCE_COLORS: Record<string, string> = {
  electric_fan: '#C6FF2E',
  glue_gun: '#F59E0B',
  led_bulb: '#0A0C0B',
  idle: '#9CA3AF',
  unknown: '#9CA3AF',
};

export default function HistoryScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { initials, avatarUri } = useProfile();

  const [readings, setReadings] = useState<Reading[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<ReadingSummary | null>(null);
  const [tariff, setTariff] = useState<number>(8.5);
  const [monthlyBudget, setMonthlyBudget] = useState<number>(DEFAULT_MONTHLY_BUDGET);
  const [exporting, setExporting] = useState(false);
  const [activePeriod, setActivePeriod] = useState<PeriodTab>('Month');
  const [selectedBarIdx, setSelectedBarIdx] = useState<number | null>(null);
  const [measurementFilter, setMeasurementFilter] = useState<ApplianceFilter>('All');
  const [simAppliance, setSimAppliance] = useState<'electric_fan' | 'glue_gun' | 'led_bulb'>('electric_fan');
  const [simHours, setSimHours] = useState(1.0);

  const fetchHistory = useCallback(async () => {
    const [status, storedTariff, storedBudget] = await Promise.all([
      getDeviceStatus(),
      getStoredTariff(),
      getStoredMonthlyBudget(),
    ]);
    setTariff(storedTariff);
    setMonthlyBudget(storedBudget);

    const deviceId = status.data?.deviceId || 'wattwise-esp32';
    const [result, summaryResult] = await Promise.all([
      getReadingHistory({ deviceId, source: 'hardware', limit: 100 }),
      getReadingSummary({ deviceId, timezoneOffsetMinutes: new Date().getTimezoneOffset() }),
    ]);

    if (result.error || status.error || summaryResult.error) {
      setError(result.error || status.error || summaryResult.error);
    } else {
      setReadings(result.data);
      setSummary(summaryResult.data);
      setError(null);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetchHistory(), 0);
    const timer = setInterval(() => void fetchHistory(), 5000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchHistory]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchHistory();
    setRefreshing(false);
  }, [fetchHistory]);

  const periodMultiplier =
    activePeriod === 'Day' ? 1 : activePeriod === 'Week' ? 7 : activePeriod === 'Year' ? 365 : 30;

  const recentSamples = readings.slice(-16);
  const trendBars = useMemo(() => {
    return recentSamples.slice(1).map((r, i) => {
      const prev = recentSamples[i];
      const delta = prev ? Math.max(0, r.energy - prev.energy) : 0;
      const estimatedSampleKwh = (Math.max(0, r.power) * (2 / 3600)) / 1000;
      const baseKwh = delta > 0 ? delta : estimatedSampleKwh;
      const kwh = baseKwh * (periodMultiplier > 1 ? Math.min(periodMultiplier, 30) : 1);
      return {
        key: r._id || r.sampleId || String(i),
        kwh,
        cost: kwh * tariff * 1.05,
        time: formatTimestamp(r.timestamp).time,
      };
    });
  }, [recentSamples, periodMultiplier, tariff]);

  const peakBarKwh = trendBars.length ? Math.max(...trendBars.map((b) => b.kwh)) : 0;
  const maxBarScale = Math.max(0.00001, peakBarKwh);

  const latest = readings[readings.length - 1];
  const totalEnergy = readings.length ? Math.max(0, latest?.energy || 0) : 0;

  const dailyKwh =
    summary?.daily?.available && summary.daily.energyKwh !== null && summary.daily.energyKwh > 0
      ? summary.daily.energyKwh
      : totalEnergy / Math.max(1, 1);
  const projectedMonthlyKwh =
    summary?.monthly?.available && summary.monthly.energyKwh !== null && summary.monthly.energyKwh > 0
      ? summary.monthly.energyKwh
      : dailyKwh * 30;

  const periodKwh =
    activePeriod === 'Day'
      ? dailyKwh
      : activePeriod === 'Week'
        ? dailyKwh * 7
        : activePeriod === 'Year'
          ? projectedMonthlyKwh * 12
          : projectedMonthlyKwh;

  const forecastBill = calculateBangladeshBill(periodKwh);
  const budgetPct = Math.min(100, Math.round((forecastBill / Math.max(1, monthlyBudget)) * 100));
  const budgetBarColor = budgetPct >= 90 ? C.red : budgetPct >= 75 ? C.amber : C.lime;
  const remainingBudget = Math.max(0, monthlyBudget - forecastBill);
  const co2Kg = periodKwh * 0.62;
  const phoneCharges = Math.round(co2Kg * 121);

  const sortedBreakdown = useMemo(() => {
    const items = summary?.applianceBreakdown ? [...summary.applianceBreakdown] : [];
    return items.sort((a, b) => b.sharePercent - a.sharePercent);
  }, [summary?.applianceBreakdown]);

  const filteredMeasurements = useMemo(() => {
    const list = readings.slice().reverse();
    return list.filter((item) => {
      if (measurementFilter === 'All') return true;
      const key = item.predictedAppliance;
      if (measurementFilter === 'LED Bulb') return key === 'led_bulb';
      if (measurementFilter === 'Electric Fan') return key === 'electric_fan';
      if (measurementFilter === 'Glue Gun') return key === 'glue_gun';
      if (measurementFilter === 'Standby') return !key || key === 'idle' || key === 'unknown';
      return true;
    });
  }, [readings, measurementFilter]);

  const handleExportCsv = async () => {
    setExporting(true);
    const limit = activePeriod === 'Day' ? 100 : activePeriod === 'Week' ? 300 : activePeriod === 'Month' ? 500 : 1000;
    const res = await exportReadingsCsv(summary?.deviceId, limit);
    setExporting(false);
    if (!res.data) {
      Alert.alert('Export failed', res.error || 'Could not export CSV.');
      return;
    }

    const lines = res.data.split('\n');
    const header = lines[0] || '';
    const now = Date.now();
    const maxAgeMs =
      activePeriod === 'Day'
        ? 24 * 3600 * 1000
        : activePeriod === 'Week'
          ? 7 * 24 * 3600 * 1000
          : activePeriod === 'Month'
            ? 30 * 24 * 3600 * 1000
            : 365 * 24 * 3600 * 1000;

    const filteredLines = lines.slice(1).filter((line) => {
      const ts = line.split(',')[0];
      const parsed = Date.parse(ts);
      if (!Number.isFinite(parsed)) return true;
      return now - parsed <= maxAgeMs;
    });
    const output = filteredLines.length > 0 ? [header, ...filteredLines].join('\n') : res.data;
    await Share.share({ message: output, title: `wattwise-${activePeriod.toLowerCase()}.csv` });
  };

  const wattsMap = { electric_fan: 15, glue_gun: 32, led_bulb: 5 };
  const savedMonthlyKwh = (wattsMap[simAppliance] * simHours * 30) / 1000;
  const newProjectedKwh = Math.max(0, projectedMonthlyKwh - savedMonthlyKwh);
  const currentMonthlyBill = calculateBangladeshBill(projectedMonthlyKwh);
  const newMonthlyBill = calculateBangladeshBill(newProjectedKwh);
  const savingsBdt = Math.max(0, currentMonthlyBill - newMonthlyBill);
  const co2SavedKg = savedMonthlyKwh * 0.62;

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

        <Text style={styles.bigTitle}>History &{'\n'}Analytics</Text>

        {/* Period Segmented Tabs */}
        <View style={styles.periodTabs}>
          {(['Day', 'Week', 'Month', 'Year'] as PeriodTab[]).map((tab) => {
            const active = activePeriod === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => {
                  setActivePeriod(tab);
                  setSelectedBarIdx(null);
                }}
                style={[styles.periodTab, active && styles.periodTabActive]}
              >
                <Text style={[styles.periodTabText, active && styles.periodTabTextActive]}>{tab}</Text>
              </Pressable>
            );
          })}
        </View>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
            <Pressable onPress={fetchHistory}>
              <Text style={styles.retryText}>Retry</Text>
            </Pressable>
          </View>
        )}

        {/* Dark Summary Card */}
        <View style={styles.darkSummaryCard}>
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>{activePeriod} Energy</Text>
            <Text style={styles.summaryValue}>{periodKwh.toFixed(2)} kWh</Text>
          </View>
          <View style={styles.summaryCol}>
            <Text style={styles.summaryLabel}>Projected Bill</Text>
            <Text style={styles.summaryValue}>Tk {forecastBill.toFixed(2)}</Text>
            <Text style={styles.summarySub}>LT-A · Tk {tariff.toFixed(2)}/unit</Text>
          </View>
        </View>

        {/* BERC Slab Warning Banner */}
        {summary?.slabStatus && (
          <View style={styles.slabBanner}>
            <View style={styles.slabDot} />
            <Text style={styles.slabBannerText}>{summary.slabStatus.warningMessage}</Text>
          </View>
        )}

        {/* White Card: Energy Consumption Trend */}
        <View style={styles.whiteCard}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.cardTitle}>Energy Consumption Trend</Text>
            <View style={styles.peakBadge}>
              <Text style={styles.peakText}>Peak: {peakBarKwh.toFixed(4)} kWh</Text>
            </View>
          </View>

          {selectedBarIdx !== null && trendBars[selectedBarIdx] && (
            <View style={styles.tooltipBox}>
              <Text style={styles.tooltipText}>
                {trendBars[selectedBarIdx].time} · {trendBars[selectedBarIdx].kwh.toFixed(4)} kWh · ৳{trendBars[selectedBarIdx].cost.toFixed(3)}
              </Text>
            </View>
          )}

          {loading && readings.length === 0 ? (
            <View style={styles.loadingBox}>
              <ActivityIndicator color={C.textDark} />
            </View>
          ) : trendBars.length === 0 ? (
            <Text style={styles.emptyText}>Waiting for consecutive readings to plot energy trend.</Text>
          ) : (
            <View style={styles.chartRow}>
              {trendBars.map((bar, idx) => {
                const selected = selectedBarIdx === idx;
                return (
                  <Pressable
                    key={bar.key}
                    onPress={() => setSelectedBarIdx(selected ? null : idx)}
                    style={styles.barTrack}
                  >
                    <View
                      style={[
                        styles.barFill,
                        {
                          height: `${Math.max(12, (bar.kwh / maxBarScale) * 100)}%`,
                          backgroundColor: selected ? C.textDark : C.lime,
                        },
                      ]}
                    />
                  </Pressable>
                );
              })}
            </View>
          )}
          <Text style={styles.cardFooterNote}>
            Daily est: {dailyKwh.toFixed(2)} kWh · {activePeriod} total: {periodKwh.toFixed(2)} kWh (tap a bar to inspect)
          </Text>
        </View>

        {/* White Card: Appliance Energy Share */}
        <View style={styles.whiteCard}>
          <Text style={styles.cardTitle}>Appliance Energy Share</Text>
          <Text style={styles.cardSubtitle}>ML Classification Breakdown</Text>

          {sortedBreakdown.length === 0 ? (
            <Text style={styles.emptyText}>No ML appliance breakdown recorded yet.</Text>
          ) : (
            <View style={styles.breakdownList}>
              {sortedBreakdown.map((item) => {
                const dotColor = APPLIANCE_COLORS[item.appliance] || '#6B7280';
                return (
                  <View key={item.appliance} style={styles.breakdownRow}>
                    <View style={styles.breakdownLeft}>
                      <View style={[styles.breakdownDot, { backgroundColor: dotColor }]} />
                      <Text style={styles.breakdownName}>{formatApplianceLabel(item.appliance)}</Text>
                    </View>
                    <View style={styles.breakdownRight}>
                      <Text style={styles.breakdownPct}>{item.sharePercent}%</Text>
                      <Text style={styles.breakdownKwh}>
                        {item.energyKwh.toFixed(3)} kWh · ৳{(item.costBdt ?? item.energyKwh * tariff * 1.05).toFixed(2)}
                      </Text>
                    </View>
                  </View>
                );
              })}
            </View>
          )}
        </View>

        {/* Dark Charcoal Card: Monthly Budget Progress */}
        <View style={styles.darkCard}>
          <Text style={styles.darkCardTitle}>Monthly Budget Progress</Text>
          <View style={styles.budgetTopRow}>
            <Text style={styles.budgetAmountLight}>
              Tk {Math.round(forecastBill)}{' '}
              <Text style={styles.budgetOfLight}>/ Tk {Math.round(monthlyBudget)} used</Text>
            </Text>
            <Text style={styles.budgetRemainingLight}>Tk {Math.round(remainingBudget)} left</Text>
          </View>
          <View style={styles.budgetBarRow}>
            <View style={styles.budgetTrackDark}>
              <View style={[styles.budgetFill, { width: `${budgetPct}%`, backgroundColor: budgetBarColor }]} />
            </View>
            <Text style={styles.budgetPctLight}>{budgetPct}%</Text>
          </View>
        </View>

        {/* White Card: "What-If" Savings Simulator */}
        <View style={styles.whiteCard}>
          <Text style={styles.cardTitle}>"What-If" Savings Simulator</Text>
          <Text style={styles.cardSubtitle}>Estimate monthly savings by reducing daily runtime</Text>

          <View style={styles.simPills}>
            {[
              { key: 'electric_fan' as const, label: 'Electric Fan' },
              { key: 'glue_gun' as const, label: 'Glue Gun' },
              { key: 'led_bulb' as const, label: 'LED Bulb' },
            ].map((opt) => {
              const active = simAppliance === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  onPress={() => setSimAppliance(opt.key)}
                  style={[styles.simPill, active && styles.simPillActive]}
                >
                  <Text style={[styles.simPillText, active && { color: C.textDark }]}>{opt.label}</Text>
                </Pressable>
              );
            })}
          </View>

          <View style={styles.simStepperRow}>
            <Text style={styles.simStepperLabel}>Reduce daily usage by</Text>
            <View style={styles.simStepper}>
              <Pressable onPress={() => setSimHours((h) => Math.max(0.5, Number((h - 0.5).toFixed(1))))} style={styles.simStepBtn}>
                <Text style={styles.simStepBtnText}>−</Text>
              </Pressable>
              <Text style={styles.simStepVal}>{simHours.toFixed(1)} hrs/day</Text>
              <Pressable onPress={() => setSimHours((h) => Math.min(4.0, Number((h + 0.5).toFixed(1))))} style={styles.simStepBtn}>
                <Text style={styles.simStepBtnText}>+</Text>
              </Pressable>
            </View>
          </View>

          <View style={styles.simResultsRow}>
            <View style={styles.simResultBox}>
              <Text style={styles.simResultLabel}>Monthly Savings</Text>
              <Text style={styles.simResultHighlight}>৳{savingsBdt.toFixed(2)}</Text>
            </View>
            <View style={styles.simResultBox}>
              <Text style={styles.simResultLabel}>New Bill</Text>
              <Text style={styles.simResultVal}>৳{newMonthlyBill.toFixed(2)}</Text>
            </View>
            <View style={styles.simResultBox}>
              <Text style={styles.simResultLabel}>CO₂ Saved</Text>
              <Text style={styles.simResultVal}>{co2SavedKg.toFixed(2)} kg</Text>
            </View>
          </View>
        </View>

        {/* Bottom Row: Soft Mint Carbon Footprint + White Export CSV */}
        <View style={styles.bottomRow}>
          <View style={styles.mintCard}>
            <Text style={styles.mintLabel}>Carbon Footprint</Text>
            <Text style={styles.mintValue}>{co2Kg.toFixed(1)} kg CO₂</Text>
            <Text style={styles.mintSub}>{phoneCharges.toLocaleString()} phone charges</Text>
          </View>

          <Pressable disabled={exporting} onPress={() => void handleExportCsv()} style={styles.exportCard}>
            <Text style={styles.exportText}>
              {exporting ? 'Exporting...' : `Export CSV\n${activePeriod} Report`}
            </Text>
          </Pressable>
        </View>

        {/* Saved Measurements Header + Single Sample Count */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Saved Measurements</Text>
          <Text style={styles.sectionCaption}>{filteredMeasurements.length} samples</Text>
        </View>

        {/* Filter Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {(['All', 'LED Bulb', 'Electric Fan', 'Glue Gun', 'Standby'] as ApplianceFilter[]).map((chip) => {
            const active = measurementFilter === chip;
            return (
              <Pressable
                key={chip}
                onPress={() => setMeasurementFilter(chip)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{chip}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.recordsCard}>
          {filteredMeasurements.length === 0 ? (
            <Text style={styles.emptyDark}>No matching records in this filter.</Text>
          ) : (
            filteredMeasurements.slice(0, 20).map((item, index) => {
              const time = formatTimestamp(item.timestamp);
              return (
                <View key={item._id || item.sampleId || index} style={styles.recordRow}>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.recordPower}>{item.power.toFixed(1)} W</Text>
                    <Text style={styles.recordMeta}>
                      {time.date} · {time.time} · {item.voltage.toFixed(1)} V · {item.current.toFixed(3)} A
                    </Text>
                  </View>
                  <Text style={styles.recordBadge}>{formatReadingTag(item.predictedAppliance)}</Text>
                </View>
              );
            })
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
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

  periodTabs: {
    flexDirection: 'row',
    backgroundColor: C.surfaceDark,
    borderRadius: 999,
    padding: 4,
  },
  periodTab: { flex: 1, paddingVertical: 8, borderRadius: 999, alignItems: 'center' },
  periodTabActive: { backgroundColor: C.lime },
  periodTabText: { ...Typography.body.semiBold, color: C.muted, fontSize: 12 },
  periodTabTextActive: { color: C.textDark, ...Typography.body.bold },

  errorBox: {
    backgroundColor: '#2A1215',
    borderRadius: 14,
    padding: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  errorText: { ...Typography.body.regular, color: '#FCA5A5', fontSize: 11, flex: 1 },
  retryText: { ...Typography.body.bold, color: C.lime, fontSize: 11 },

  darkSummaryCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 22,
    padding: 18,
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  summaryCol: { flex: 1, gap: 4 },
  summaryLabel: { ...Typography.body.regular, color: C.muted, fontSize: 11 },
  summaryValue: { ...Typography.heading.bold, color: C.textLight, fontSize: 22 },
  summarySub: { ...Typography.body.regular, color: C.muted, fontSize: 10 },

  slabBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: C.surfaceDark,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  slabDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: C.lime },
  slabBannerText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 11, flex: 1 },

  whiteCard: {
    backgroundColor: C.surfaceLight,
    borderRadius: 24,
    padding: 18,
    gap: 8,
  },
  cardHeaderRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  cardTitle: { ...Typography.heading.bold, color: C.textDark, fontSize: 15 },
  cardSubtitle: { ...Typography.body.regular, color: '#6B7280', fontSize: 11 },
  peakBadge: { backgroundColor: '#F3F4F6', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  peakText: { ...Typography.body.semiBold, color: '#4B5563', fontSize: 10 },
  tooltipBox: {
    alignSelf: 'flex-start',
    backgroundColor: C.textDark,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  tooltipText: { ...Typography.body.semiBold, color: C.lime, fontSize: 10 },
  loadingBox: { height: 100, alignItems: 'center', justifyContent: 'center' },
  emptyText: { ...Typography.body.regular, color: '#6B7280', fontSize: 11, paddingVertical: 12 },
  chartRow: { height: 110, flexDirection: 'row', alignItems: 'flex-end', gap: 5, marginTop: 6 },
  barTrack: {
    flex: 1,
    height: '100%',
    backgroundColor: '#F3F4F6',
    borderRadius: 6,
    justifyContent: 'flex-end',
    overflow: 'hidden',
  },
  barFill: { width: '100%', borderRadius: 6 },
  cardFooterNote: { ...Typography.body.regular, color: '#6B7280', fontSize: 10, marginTop: 4 },

  breakdownList: { gap: 10, marginTop: 4 },
  breakdownRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  breakdownLeft: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  breakdownDot: { width: 10, height: 10, borderRadius: 5 },
  breakdownName: { ...Typography.body.semiBold, color: C.textDark, fontSize: 12 },
  breakdownRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  breakdownPct: { ...Typography.body.bold, color: C.textDark, fontSize: 12 },
  breakdownKwh: { ...Typography.body.regular, color: '#6B7280', fontSize: 10 },

  // Dark Budget Card
  darkCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 24,
    padding: 18,
    gap: 8,
  },
  darkCardTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 15 },
  budgetTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  budgetAmountLight: { ...Typography.heading.bold, color: C.textLight, fontSize: 17 },
  budgetOfLight: { ...Typography.body.regular, color: C.muted, fontSize: 12 },
  budgetRemainingLight: { ...Typography.body.regular, color: C.muted, fontSize: 11 },
  budgetBarRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 4 },
  budgetTrackDark: { flex: 1, height: 8, backgroundColor: '#232625', borderRadius: 999, overflow: 'hidden' },
  budgetFill: { height: '100%', borderRadius: 999 },
  budgetPctLight: { ...Typography.body.bold, color: C.textLight, fontSize: 11 },

  // Simulator
  simPills: { flexDirection: 'row', gap: 8, marginTop: 4 },
  simPill: { flex: 1, backgroundColor: '#F3F4F6', paddingVertical: 8, borderRadius: 999, alignItems: 'center' },
  simPillActive: { backgroundColor: C.lime },
  simPillText: { ...Typography.body.bold, color: '#4B5563', fontSize: 11 },
  simStepperRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 6 },
  simStepperLabel: { ...Typography.body.semiBold, color: C.textDark, fontSize: 12 },
  simStepper: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  simStepBtn: { width: 28, height: 28, borderRadius: 14, backgroundColor: '#F3F4F6', alignItems: 'center', justifyContent: 'center' },
  simStepBtnText: { ...Typography.heading.bold, color: C.textDark, fontSize: 16 },
  simStepVal: { ...Typography.heading.bold, color: C.textDark, fontSize: 12 },
  simResultsRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  simResultBox: { flex: 1, backgroundColor: '#F9FAFB', borderRadius: 12, padding: 10, gap: 2 },
  simResultLabel: { ...Typography.body.regular, color: '#6B7280', fontSize: 10 },
  simResultHighlight: { ...Typography.heading.bold, color: C.textDark, backgroundColor: C.lime, alignSelf: 'flex-start', paddingHorizontal: 6, borderRadius: 6, fontSize: 14 },
  simResultVal: { ...Typography.heading.bold, color: C.textDark, fontSize: 14 },

  // Bottom Row
  bottomRow: { flexDirection: 'row', gap: 12 },
  mintCard: {
    flex: 1,
    backgroundColor: C.mintBg,
    borderRadius: 24,
    padding: 18,
    gap: 4,
  },
  mintLabel: { ...Typography.body.semiBold, color: C.mintText, fontSize: 11 },
  mintValue: { ...Typography.heading.extraBold, color: C.mintText, fontSize: 19, marginTop: 2 },
  mintSub: { ...Typography.body.regular, color: C.mintText, fontSize: 10 },
  exportCard: {
    flex: 1,
    backgroundColor: C.surfaceLight,
    borderRadius: 24,
    padding: 18,
    justifyContent: 'center',
    alignItems: 'center',
  },
  exportText: { ...Typography.heading.bold, color: C.textDark, fontSize: 13, textAlign: 'center', lineHeight: 19 },

  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 4 },
  sectionTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 16 },
  sectionCaption: { ...Typography.body.regular, color: C.muted, fontSize: 11 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: { backgroundColor: C.surfaceDark, paddingHorizontal: 14, paddingVertical: 7, borderRadius: 999 },
  chipActive: { backgroundColor: C.lime },
  chipText: { ...Typography.body.semiBold, color: C.muted, fontSize: 11 },
  chipTextActive: { ...Typography.body.bold, color: C.textDark },

  recordsCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  emptyDark: { ...Typography.body.regular, color: C.muted, fontSize: 11, paddingVertical: 14 },
  recordRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
  },
  recordPower: { ...Typography.heading.bold, color: C.textLight, fontSize: 13 },
  recordMeta: { ...Typography.body.regular, color: C.muted, fontSize: 10, marginTop: 2 },
  recordBadge: { ...Typography.body.bold, color: C.lime, fontSize: 10 },
});
