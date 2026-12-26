import { Pressable, StyleSheet, View } from 'react-native';

export function NotificationBellButton({
  hasUnread = false,
  onPress,
}: {
  hasUnread?: boolean;
  onPress?: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      style={styles.button}
      accessibilityRole="button"
      accessibilityLabel="View Alerts"
    >
      {/* Crisp minimalist outline bell */}
      <View style={styles.bellWrap}>
        <View style={styles.bellTopDot} />
        <View style={styles.bellBody} />
        <View style={styles.bellBase} />
        <View style={styles.bellClapper} />
      </View>

      {hasUnread && <View style={styles.unreadDot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#151716',
    borderWidth: 1,
    borderColor: '#262928',
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  bellWrap: {
    width: 18,
    height: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bellTopDot: {
    width: 4,
    height: 2,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderWidth: 1.5,
    borderBottomWidth: 0,
    borderColor: '#FFFFFF',
    marginBottom: -0.5,
  },
  bellBody: {
    width: 13,
    height: 11,
    borderTopLeftRadius: 6.5,
    borderTopRightRadius: 6.5,
    borderWidth: 1.6,
    borderBottomWidth: 0,
    borderColor: '#FFFFFF',
  },
  bellBase: {
    width: 16,
    height: 1.6,
    borderRadius: 1,
    backgroundColor: '#FFFFFF',
  },
  bellClapper: {
    width: 4,
    height: 2.2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 2,
    backgroundColor: '#FFFFFF',
    marginTop: 1,
  },
  unreadDot: {
    position: 'absolute',
    top: 7,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#C6FF34',
    borderWidth: 2,
    borderColor: '#151716',
  },
});
