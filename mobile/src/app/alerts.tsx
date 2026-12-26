import { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
  clearAlerts,
  formatTimestamp,
  getAlerts,
  getDeviceStatus,
  getLatestReading,
  getReadingSummary,
} from '@/services/api';
import { GridAlert, Reading, ReadingSummary } from '@/services/types';

const C = {
  bg: '#000000',
  surfaceDark: '#151716',
  surfaceLight: '#FFFFFF',
  violet: '#7F3AED',
  lime: '#C6FF34',
  amberBg: '#7F3AED',
  amberText: '#FFFFFF',
  amber: '#F59E0B',
  coralBg: '#3B181A',
  coralAccent: '#F87171',
  softCoral: '#FEE2E2',
  red: '#EF4444',
  emerald: '#10B981',
  textLight: '#FFFFFF',
  textDark: '#000000',
  muted: '#8E939B',
};

type FilterTab = 'All' | 'Critical' | 'Standby' | 'Resolved';

interface GroupedAlert {
  key: string;
  alert: GridAlert;
  count: number;
  resolved: boolean;
}

export default function AlertsScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { initials, avatarUri } = useProfile();

  const [alerts, setAlerts] = useState<GridAlert[]>([]);
  const [reading, setReading] = useState<Reading | null>(null);
  const [summary, setSummary] = useState<ReadingSummary | null>(null);
  const [deviceId, setDeviceId] = useState('wattwise-esp32');
  const [refreshing, setRefreshing] = useState(false);

  const [filter, setFilter] = useState<FilterTab>('All');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [acknowledgedIds, setAcknowledgedIds] = useState<Set<string>>(new Set());
  const [snoozedIds, setSnoozedIds] = useState<Set<string>>(new Set());
  const [dismissedForgottenId, setDismissedForgottenId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    const status = await getDeviceStatus();
    const id = status.data?.deviceId || 'wattwise-esp32';
    if (status.data?.deviceId) setDeviceId(status.data.deviceId);
    const [alertsRes, latestRes, summaryRes] = await Promise.all([
      getAlerts(),
      getLatestReading({ deviceId: id, source: 'hardware' }),
      getReadingSummary({ deviceId: id, timezoneOffsetMinutes: new Date().getTimezoneOffset() }),
    ]);
    if (alertsRes.data) setAlerts(alertsRes.data.alerts);
    if (!latestRes.error && !latestRes.isEmpty && latestRes.data) {
      setReading(latestRes.data);
    }
    if (!summaryRes.error && summaryRes.data) {
      setSummary(summaryRes.data);
    }
  }, []);

  useEffect(() => {
    const initial = setTimeout(() => void fetchData(), 0);
    const timer = setInterval(() => void fetchData(), 3000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, [fetchData]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await fetchData();
    setRefreshing(false);
  }, [fetchData]);

  const activeAlerts = useMemo(
    () => alerts.filter((a) => !snoozedIds.has(a.id)),
    [alerts, snoozedIds]
  );

  const unreadCount = useMemo(
    () => activeAlerts.filter((a) => !acknowledgedIds.has(a.id)).length,
    [activeAlerts, acknowledgedIds]
  );

  // Group consecutive identical alerts (same type + title)
  const groupedAlerts = useMemo<GroupedAlert[]>(() => {
    const groups: GroupedAlert[] = [];
    for (const alert of activeAlerts) {
      const resolved = acknowledgedIds.has(alert.id);
      const last = groups[groups.length - 1];
      if (last && last.alert.type === alert.type && last.alert.title === alert.title && last.resolved === resolved) {
        last.count += 1;
      } else {
        groups.push({
          key: `${alert.id}-${alert.type}`,
          alert,
          count: 1,
          resolved,
        });
      }
    }
    return groups;
  }, [activeAlerts, acknowledgedIds]);

  const filteredGroups = useMemo(() => {
    return groupedAlerts.filter((g) => {
      if (filter === 'All') return true;
      if (filter === 'Resolved') return g.resolved;
      if (filter === 'Critical') return !g.resolved && g.alert.severity === 'critical';
      if (filter === 'Standby') return !g.resolved && g.alert.type === 'standby_load';
      return true;
    });
  }, [groupedAlerts, filter]);

  const latestAlert = activeAlerts[0] || null;
  const forgottenAlert =
    activeAlerts.find(
      (a) => a.type === 'forgotten_on' && a.id !== dismissedForgottenId && !acknowledgedIds.has(a.id)
    ) || null;

  const voltage = reading?.voltage ?? 228.7;
  const voltagePercent = Math.min(100, Math.max(0, ((voltage - 190) / (260 - 190)) * 100));
  const voltageHealthy = voltage >= 200 && voltage <= 250;
  const freq = reading?.frequency ? reading.frequency.toFixed(1) : '50.0';

  const slabStatus = summary?.slabStatus;
  const kwhToNext = slabStatus?.kwhToNextSlab ?? null;
  const slabProgressPct = kwhToNext !== null ? Math.min(100, Math.max(10, Math.round((1 - Math.min(kwhToNext, 125) / 125) * 100))) : 35;

  const handleAcknowledge = (id: string) => {
    setAcknowledgedIds((prev) => new Set(prev).add(id));
  };

  const handleSnooze = (id: string) => {
    setSnoozedIds((prev) => new Set(prev).add(id));
    setExpandedKey(null);
  };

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
          <Text style={styles.nodeTag}>{deviceId}</Text>
          <View style={styles.topRight}>
            <NotificationBellButton hasUnread={unreadCount > 0} />
            <Pressable onPress={() => router.push('/profile')} style={styles.avatarCircle}>
              {avatarUri ? (
                <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
              ) : (
                <Text style={styles.avatarText}>{initials}</Text>
              )}
            </Pressable>
          </View>
        </View>

        {/* Title & Single Unread Badge */}
        <View style={styles.titleRow}>
          <Text style={styles.pageTitle}>Alerts &{'\n'}Grid Health</Text>
          <View style={styles.unreadBadge}>
            <Text style={styles.unreadCount}>{unreadCount}</Text>
            <Text style={styles.unreadLabel}>Unread</Text>
          </View>
        </View>

        {/* 1. Hero Card — Current Grid Status (White #FFFFFF) */}
        <View style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={styles.heroLabel}>Current Grid Status</Text>
              <View style={styles.voltageRow}>
                <Text style={styles.voltageValue}>{reading ? voltage.toFixed(1) : '—'}</Text>
                <Text style={styles.voltageUnit}>V</Text>
              </View>
              <Text style={styles.heroSubText} numberOfLines={2}>
                {latestAlert ? latestAlert.message : 'Safe range: 200–250 V nominal'}
              </Text>
            </View>

            <View
              style={[
                styles.heroBadge,
                { backgroundColor: voltageHealthy && !latestAlert ? '#ECFCCB' : C.softCoral },
              ]}
            >
              <Text
                style={[
                  styles.heroBadgeIcon,
                  { color: voltageHealthy && !latestAlert ? '#3F6212' : C.red },
                ]}
              >
                {voltageHealthy && !latestAlert ? '✓' : '△'}
              </Text>
            </View>
          </View>

          {/* Subtle Horizontal Safe-Range Bar (200–250 V) */}
          <View style={styles.rangeWrap}>
            <View style={styles.rangeTrack}>
              <View style={styles.rangeSafeZone} />
              <View
                style={[
                  styles.rangeMarker,
                  {
                    left: `${voltagePercent}%`,
                    backgroundColor: voltageHealthy ? C.textDark : C.red,
                  },
                ]}
              />
            </View>
            <View style={styles.rangeLabels}>
              <Text style={styles.rangeLabelText}>200 V</Text>
              <Text style={styles.rangeLabelText}>Safe Range</Text>
              <Text style={styles.rangeLabelText}>250 V</Text>
            </View>
          </View>

          <View style={styles.statusPill}>
            <Text style={styles.statusPillText}>
              {latestAlert ? `${latestAlert.title} · Active` : 'Grid Nominal · Active'}
            </Text>
          </View>
        </View>

        {/* 2. 2-Column Smart Status Cards */}
        <View style={styles.smartRow}>
          <View style={styles.gridHealthCard}>
            <Text style={styles.smartLabelDark}>Grid Health</Text>
            <Text style={styles.smartValueDark}>{freq} Hz</Text>
            <Text style={styles.smartSubDark}>
              {voltageHealthy ? 'Normal · Stable' : 'Out of Range'}
            </Text>
          </View>

          <Pressable onPress={() => router.push('/history')} style={styles.slabCard}>
            <Text style={styles.slabLabel}>BERC Slab Warning</Text>
            <Text style={styles.slabValue}>
              {kwhToNext !== null ? `${kwhToNext.toFixed(1)} kWh` : 'Tracking'}
            </Text>
            <View style={styles.slabTrack}>
              <View style={[styles.slabFill, { width: `${slabProgressPct}%` }]} />
            </View>
            <Text style={styles.slabSub} numberOfLines={1}>
              {kwhToNext !== null ? 'to next slab tier' : 'Tap for forecast'}
            </Text>
          </Pressable>
        </View>

        {/* 3. Contextual Banner — Forgotten-On Runtime Alert */}
        {forgottenAlert && (
          <View style={styles.forgottenCard}>
            <View style={styles.forgottenHeader}>
              <Text style={styles.forgottenTitle}>{forgottenAlert.title}</Text>
              <Text style={styles.forgottenBadge}>SAFETY</Text>
            </View>
            <Text style={styles.forgottenMsg}>{forgottenAlert.message}</Text>
            <View style={styles.forgottenActions}>
              <Pressable
                onPress={() => setDismissedForgottenId(forgottenAlert.id)}
                style={styles.forgottenBtnSecondary}
              >
                <Text style={styles.forgottenBtnSecondaryText}>Dismiss</Text>
              </Pressable>
              <Pressable
                onPress={() => handleSnooze(forgottenAlert.id)}
                style={styles.forgottenBtnPrimary}
              >
                <Text style={styles.forgottenBtnPrimaryText}>Snooze 1h</Text>
              </Pressable>
            </View>
          </View>
        )}

        {/* 4. Alert History Section */}
        <View style={styles.historyHeader}>
          <Text style={styles.historyTitle}>Alert History</Text>
          {alerts.length > 0 && (
            <Pressable
              onPress={() => {
                void clearAlerts().then(() => {
                  setAlerts([]);
                  setAcknowledgedIds(new Set());
                  setSnoozedIds(new Set());
                });
              }}
            >
              <Text style={styles.clearText}>Clear All</Text>
            </Pressable>
          )}
        </View>

        {/* Filter Chips */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipsRow}>
          {(['All', 'Critical', 'Standby', 'Resolved'] as FilterTab[]).map((tab) => {
            const active = filter === tab;
            return (
              <Pressable
                key={tab}
                onPress={() => setFilter(tab)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{tab}</Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Grouped Alert List */}
        <View style={styles.historyCard}>
          {filteredGroups.length === 0 ? (
            <Text style={styles.emptyDark}>No matching alerts in this filter.</Text>
          ) : (
            filteredGroups.map((group) => {
              const { alert, count, resolved } = group;
              const isExpanded = expandedKey === group.key;
              const dotColor = resolved
                ? C.emerald
                : alert.type === 'standby_load'
                  ? C.amber
                  : C.red;

              return (
                <Pressable
                  key={group.key}
                  onPress={() => setExpandedKey(isExpanded ? null : group.key)}
                  style={styles.alertItem}
                >
                  <View style={styles.alertRow}>
                    <View style={[styles.alertRowDot, { backgroundColor: dotColor }]} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.alertTitle}>
                        {alert.title}
                        {count > 1 ? ` · ${count}×` : ''}
                      </Text>
                      <Text style={styles.alertMsg}>
                        {alert.message} · {formatTimestamp(alert.timestamp).time}
                      </Text>
                    </View>
                    <Text style={styles.chevron}>{isExpanded ? '▴' : '▾'}</Text>
                  </View>

                  {isExpanded && (
                    <View style={styles.alertActions}>
                      {!resolved && (
                        <Pressable
                          onPress={() => handleAcknowledge(alert.id)}
                          style={styles.actionPillDark}
                        >
                          <Text style={styles.actionPillLightText}>Acknowledge</Text>
                        </Pressable>
                      )}
                      <Pressable
                        onPress={() => handleSnooze(alert.id)}
                        style={styles.actionPillDark}
                      >
                        <Text style={styles.actionPillLightText}>Snooze (1 hr)</Text>
                      </Pressable>
                      <Pressable
                        onPress={() => router.push('/settings')}
                        style={styles.actionPillLime}
                      >
                        <Text style={styles.actionPillDarkText}>Adjust Limit</Text>
                      </Pressable>
                    </View>
                  )}
                </Pressable>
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
  unreadBadge: {
    backgroundColor: C.surfaceDark,
    borderRadius: 16,
    paddingHorizontal: 16,
    paddingVertical: 9,
    alignItems: 'center',
  },
  unreadCount: { ...Typography.number.bold, color: C.textLight, fontSize: 18 },
  unreadLabel: { ...Typography.body.regular, color: C.muted, fontSize: 10 },

  // Hero Card
  heroCard: {
    backgroundColor: C.surfaceLight,
    borderRadius: 26,
    padding: 22,
    gap: 14,
  },
  heroTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  heroLabel: { ...Typography.body.semiBold, color: '#6B7280', fontSize: 13 },
  voltageRow: { flexDirection: 'row', alignItems: 'baseline' },
  voltageValue: { ...Typography.number.bold, color: C.textDark, fontSize: 40, letterSpacing: -1.1 },
  voltageUnit: { ...Typography.heading.bold, color: C.textDark, fontSize: 18, marginLeft: 5 },
  heroSubText: { ...Typography.body.regular, color: '#4B5563', fontSize: 12, lineHeight: 17 },
  heroBadge: {
    width: 64,
    height: 64,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroBadgeIcon: { fontSize: 28, fontWeight: '700' },

  rangeWrap: { gap: 6 },
  rangeTrack: {
    height: 8,
    backgroundColor: '#F3F4F6',
    borderRadius: 999,
    position: 'relative',
    justifyContent: 'center',
  },
  rangeSafeZone: {
    position: 'absolute',
    left: '14%',
    right: '14%',
    height: '100%',
    backgroundColor: '#DCFCE7',
    borderRadius: 999,
  },
  rangeMarker: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    marginLeft: -7,
  },
  rangeLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  rangeLabelText: { ...Typography.body.regular, color: '#6B7280', fontSize: 10 },

  statusPill: {
    alignSelf: 'flex-start',
    backgroundColor: C.lime,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  statusPillText: { ...Typography.body.bold, color: C.textDark, fontSize: 11 },

  // 2-Column Smart Cards
  smartRow: { flexDirection: 'row', gap: 14 },
  gridHealthCard: {
    flex: 1,
    backgroundColor: C.lime,
    borderRadius: 24,
    padding: 18,
    gap: 6,
  },
  smartLabelDark: { ...Typography.body.semiBold, color: '#263008', fontSize: 11 },
  smartValueDark: { ...Typography.heading.extraBold, color: C.textDark, fontSize: 22, marginTop: 2 },
  smartSubDark: { ...Typography.body.semiBold, color: '#263008', fontSize: 11 },

  slabCard: {
    flex: 1,
    backgroundColor: C.amberBg,
    borderRadius: 24,
    padding: 18,
    gap: 6,
  },
  slabLabel: { ...Typography.body.semiBold, color: '#78350F', fontSize: 11 },
  slabValue: { ...Typography.heading.extraBold, color: C.amberText, fontSize: 22, marginTop: 2 },
  slabTrack: { height: 6, backgroundColor: '#FDE68A', borderRadius: 999, overflow: 'hidden' },
  slabFill: { height: '100%', backgroundColor: '#D97706', borderRadius: 999 },
  slabSub: { ...Typography.body.regular, color: '#78350F', fontSize: 10 },

  // Forgotten-On Banner
  forgottenCard: {
    backgroundColor: C.coralBg,
    borderRadius: 22,
    padding: 18,
    gap: 10,
  },
  forgottenHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  forgottenTitle: { ...Typography.heading.bold, color: C.coralAccent, fontSize: 16 },
  forgottenBadge: { ...Typography.body.bold, color: C.coralAccent, fontSize: 10, letterSpacing: 0.8 },
  forgottenMsg: { ...Typography.body.regular, color: '#FECACA', fontSize: 12 },
  forgottenActions: { flexDirection: 'row', gap: 10, marginTop: 2 },
  forgottenBtnSecondary: {
    backgroundColor: 'rgba(255,255,255,0.1)',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  forgottenBtnSecondaryText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 11 },
  forgottenBtnPrimary: {
    backgroundColor: C.coralAccent,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 999,
  },
  forgottenBtnPrimaryText: { ...Typography.body.bold, color: C.textDark, fontSize: 11 },

  // Alert History
  historyHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4 },
  historyTitle: { ...Typography.heading.bold, color: C.textLight, fontSize: 19 },
  clearText: { ...Typography.body.bold, color: C.coralAccent, fontSize: 12 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  chip: {
    backgroundColor: C.surfaceDark,
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  chipActive: { backgroundColor: C.lime },
  chipText: { ...Typography.body.semiBold, color: C.muted, fontSize: 11 },
  chipTextActive: { ...Typography.body.bold, color: C.textDark },

  historyCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 24,
    padding: 18,
    gap: 12,
  },
  emptyDark: { ...Typography.body.regular, color: C.muted, fontSize: 12, paddingVertical: 6 },
  alertItem: { gap: 10, paddingBottom: 10 },
  alertRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  alertRowDot: { width: 9, height: 9, borderRadius: 5 },
  alertTitle: { ...Typography.body.bold, color: C.textLight, fontSize: 13 },
  alertMsg: { ...Typography.body.regular, color: C.muted, fontSize: 11 },
  chevron: { color: C.muted, fontSize: 12 },
  alertActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingLeft: 19 },
  actionPillDark: {
    backgroundColor: '#232625',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  actionPillLightText: { ...Typography.body.semiBold, color: C.textLight, fontSize: 10 },
  actionPillLime: {
    backgroundColor: C.lime,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  actionPillDarkText: { ...Typography.body.bold, color: C.textDark, fontSize: 10 },
});
