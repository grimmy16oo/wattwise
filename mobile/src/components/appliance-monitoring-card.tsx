import { StyleSheet, Text, View } from 'react-native';

import { Typography } from '@/constants/typography';
import { formatTimestamp } from '@/services/api';
import { AppliancePrediction, AppliancePredictionItem, ModelStatus } from '@/services/types';

const C = {
  surface: '#FFFFFF',
  green: '#123D32',
  greenLight: '#E7F0E9',
  lime: '#B7E36A',
  text: '#26352F',
  muted: '#87918A',
  border: '#E9EDE7',
  amberBg: '#FFF4E5',
  amberText: '#9B5D00',
  bulbColor: '#7CAF76',
  fanColor: '#2E7D67',
  glueColor: '#E9A34B',
  otherColor: '#DCE4DA',
};

interface Props {
  prediction: AppliancePrediction | null;
  modelStatus: ModelStatus | null;
  measuredPowerW?: number | null;
}

export function ApplianceMonitoringCard({ prediction, modelStatus, measuredPowerW }: Props) {
  const modelOnline = modelStatus?.online === true;
  const time = formatTimestamp(prediction?.predictedAt || prediction?.timestamp);

  const totalW = measuredPowerW ?? prediction?.totalMeasuredPowerW ?? 0;
  const bulb = prediction?.appliances.bulb;
  const fan = prediction?.appliances.fan;
  const glue = prediction?.appliances.glue_gun;

  const estSum = (bulb?.estimated_power_w || 0) + (fan?.estimated_power_w || 0) + (glue?.estimated_power_w || 0);
  const denom = Math.max(1, totalW, estSum);
  const residualW = Math.max(0, totalW - estSum);

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View>
          <Text style={styles.title}>Appliance Monitoring</Text>
          <Text style={styles.subtitle}>ML inference from aggregate meter load</Text>
        </View>
        <View style={[styles.statusBadge, modelOnline ? styles.statusOnline : styles.statusOffline]}>
          <View style={[styles.dot, { backgroundColor: modelOnline ? C.green : C.muted }]} />
          <Text style={styles.statusText}>
            {modelOnline
              ? `Model v${modelStatus?.modelVersion || '1.0'}`
              : 'Model Offline'}
          </Text>
        </View>
      </View>

      {!prediction ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>Predictions unavailable</Text>
          <Text style={styles.emptyBody}>
            {modelOnline
              ? 'Waiting for the next hardware reading to run appliance classification.'
              : 'Start the WattWise ML inference service to identify active appliances.'}
          </Text>
        </View>
      ) : (
        <>
          {prediction.uncertain && (
            <View style={styles.uncertainBox}>
              <Text style={styles.uncertainText}>
                Uncertain prediction: overlapping appliance signatures or heating cycle transition.
              </Text>
            </View>
          )}

          <View style={styles.breakdownBox}>
            <View style={styles.breakdownHeader}>
              <Text style={styles.breakdownLabel}>Total measured power</Text>
              <Text style={styles.breakdownTotal}>{totalW.toFixed(1)} W</Text>
            </View>
            <View style={styles.barTrack}>
              {bulb && bulb.estimated_power_w > 0 ? (
                <View style={[styles.barSeg, { flex: bulb.estimated_power_w / denom, backgroundColor: C.bulbColor }]} />
              ) : null}
              {fan && fan.estimated_power_w > 0 ? (
                <View style={[styles.barSeg, { flex: fan.estimated_power_w / denom, backgroundColor: C.fanColor }]} />
              ) : null}
              {glue && glue.estimated_power_w > 0 ? (
                <View style={[styles.barSeg, { flex: glue.estimated_power_w / denom, backgroundColor: C.glueColor }]} />
              ) : null}
              {residualW > 0 ? (
                <View style={[styles.barSeg, { flex: residualW / denom, backgroundColor: C.otherColor }]} />
              ) : null}
            </View>
            <Text style={styles.disclaimer}>
              Appliance watts below are model estimates, not directly measured sub-meters.
            </Text>
          </View>

          <ApplianceRow name="LED Bulb (5W)" color={C.bulbColor} item={bulb!} />
          <ApplianceRow name="Electric Fan (10–20W)" color={C.fanColor} item={fan!} />
          <ApplianceRow name="Glue Gun (~30W)" color={C.glueColor} item={glue!} isLast />

          <Text style={styles.footerText}>
            Last prediction: {time.date}, {time.time} · {prediction.selectedModel || 'RandomForest'}
          </Text>
        </>
      )}
    </View>
  );
}

function ApplianceRow({
  name,
  color,
  item,
  isLast = false,
}: {
  name: string;
  color: string;
  item: AppliancePredictionItem;
  isLast?: boolean;
}) {
  const pct = Math.round(item.probability * 100);
  return (
    <View style={[styles.row, !isLast && styles.rowBorder]}>
      <View style={styles.rowLeft}>
        <View style={[styles.swatch, { backgroundColor: item.detected ? color : C.otherColor }]} />
        <View>
          <Text style={styles.appName}>{name}</Text>
          <Text style={styles.appMeta}>
            Confidence: {pct}% · Est. {item.estimated_power_w.toFixed(1)} W
          </Text>
        </View>
      </View>
      <View style={[styles.pill, item.detected ? styles.pillOn : styles.pillOff]}>
        <Text style={[styles.pillText, item.detected ? styles.pillTextOn : styles.pillTextOff]}>
          {item.detected ? 'Detected' : 'Not detected'}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: C.surface,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: C.border,
    padding: 17,
    marginBottom: 18,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 14,
  },
  title: { ...Typography.heading.bold, color: C.green, fontSize: 15 },
  subtitle: { ...Typography.body.regular, color: C.muted, fontSize: 10, marginTop: 2 },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
  },
  statusOnline: { backgroundColor: C.greenLight },
  statusOffline: { backgroundColor: '#F1F4EE' },
  dot: { width: 7, height: 7, borderRadius: 4 },
  statusText: { ...Typography.body.semiBold, fontSize: 9, color: C.text },
  emptyBox: {
    backgroundColor: '#F5F7F2',
    borderRadius: 14,
    padding: 14,
  },
  emptyTitle: { ...Typography.body.bold, color: C.text, fontSize: 12 },
  emptyBody: { ...Typography.body.regular, color: C.muted, fontSize: 10, marginTop: 4, lineHeight: 15 },
  uncertainBox: {
    backgroundColor: C.amberBg,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  uncertainText: { ...Typography.body.semiBold, color: C.amberText, fontSize: 10, lineHeight: 14 },
  breakdownBox: {
    backgroundColor: '#F5F7F2',
    borderRadius: 14,
    padding: 12,
    marginBottom: 12,
  },
  breakdownHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 8 },
  breakdownLabel: { ...Typography.body.semiBold, color: C.text, fontSize: 11 },
  breakdownTotal: { ...Typography.number.bold, color: C.green, fontSize: 15 },
  barTrack: {
    height: 10,
    borderRadius: 6,
    backgroundColor: C.otherColor,
    flexDirection: 'row',
    overflow: 'hidden',
    gap: 2,
  },
  barSeg: { height: '100%' },
  disclaimer: { ...Typography.body.regular, color: C.muted, fontSize: 9, marginTop: 7 },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
  },
  rowBorder: { borderBottomWidth: 1, borderBottomColor: C.border },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 },
  swatch: { width: 10, height: 10, borderRadius: 3 },
  appName: { ...Typography.body.bold, color: C.text, fontSize: 12 },
  appMeta: { ...Typography.body.regular, color: C.muted, fontSize: 10, marginTop: 2 },
  pill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  pillOn: { backgroundColor: C.greenLight },
  pillOff: { backgroundColor: '#F1F4EE' },
  pillText: { ...Typography.body.bold, fontSize: 10 },
  pillTextOn: { color: C.green },
  pillTextOff: { color: C.muted },
  footerText: { ...Typography.body.regular, color: C.muted, fontSize: 9, marginTop: 10 },
});
