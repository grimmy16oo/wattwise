import { useEffect, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { signOut } from 'firebase/auth';

import { useFloatingTabBarClearance } from '@/components/floating-tab-bar';
import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';
import { firebaseAuth } from '@/services/firebase';

const C = {
  bg: '#000000',
  surfaceDark: '#151716',
  violet: '#7F3AED',
  lime: '#C6FF34',
  textLight: '#FFFFFF',
  textDark: '#000000',
  muted: '#8E939B',
  red: '#F87171',
};

const EXTRA_PROFILE_KEY = '@wattwise:extra_profile';

export default function ProfileScreen() {
  const router = useRouter();
  const bottomClearance = useFloatingTabBarClearance();
  const { displayName, email, initials, avatarUri, updateProfile, updateAvatar, clearProfile } =
    useProfile();

  const [nameInput, setNameInput] = useState(displayName || '');
  const [emailInput, setEmailInput] = useState(email || '');
  const [phoneInput, setPhoneInput] = useState('');
  const [locationInput, setLocationInput] = useState('Dhaka, Bangladesh');
  const [saving, setSaving] = useState(false);

  const isFirebaseAuthenticated = Boolean(firebaseAuth.currentUser?.email);

  useEffect(() => {
    setNameInput(displayName || '');
    setEmailInput(email || '');
    AsyncStorage.getItem(EXTRA_PROFILE_KEY).then((extraRaw) => {
      if (extraRaw) {
        try {
          const parsed = JSON.parse(extraRaw);
          if (parsed.phone) setPhoneInput(parsed.phone);
          if (parsed.location) setLocationInput(parsed.location);
        } catch {}
      }
    });
  }, [displayName, email]);

  const pickAvatar = async () => {
    try {
      const ImagePicker = require('expo-image-picker');
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', 'Allow photo library access to upload a profile picture.');
        return;
      }
      const res = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      });
      if (!res.canceled && res.assets?.[0]?.uri) {
        await updateAvatar(res.assets[0].uri);
      }
    } catch {
      Alert.alert('Photo Picker', 'Install expo-image-picker to select photos from your gallery.');
    }
  };

  const handleSave = async () => {
    const trimmedName = nameInput.trim();
    if (!trimmedName) {
      Alert.alert('Name required', 'Please enter a display name.');
      return;
    }
    setSaving(true);
    await updateProfile({
      displayName: trimmedName,
      email: isFirebaseAuthenticated ? email : emailInput.trim(),
    });
    await AsyncStorage.setItem(
      EXTRA_PROFILE_KEY,
      JSON.stringify({ phone: phoneInput.trim(), location: locationInput.trim() })
    );
    setSaving(false);
    Alert.alert('Saved', 'Your profile has been updated.');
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

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar style="light" />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingBottom: bottomClearance + 36 }]}
        >
          {/* Top Bar */}
          <View style={styles.topBar}>
            <Pressable onPress={() => router.back()} style={styles.backBtn}>
              <Text style={styles.backText}>← Back</Text>
            </Pressable>
            <Pressable onPress={() => router.push('/auth')} style={styles.authBtn}>
              <Text style={styles.authBtnText}>Sign In / Switch</Text>
            </Pressable>
          </View>

          <Text style={styles.pageTitle}>My Profile</Text>

          {/* 1. Profile Header Card (Violet #7F3AED) */}
          <View style={styles.violetHeaderCard}>
            <Pressable onPress={pickAvatar} style={styles.avatarWrap}>
              <View style={styles.avatarCircle}>
                {avatarUri ? (
                  <Image source={{ uri: avatarUri }} style={styles.avatarImg} />
                ) : (
                  <Text style={styles.avatarInitials}>{initials}</Text>
                )}
              </View>
              <View style={styles.editBadge}>
                <Text style={styles.editBadgeText}>✎</Text>
              </View>
            </Pressable>

            <View style={{ flex: 1 }}>
              <Text style={styles.displayName} numberOfLines={1}>
                {displayName}
              </Text>
              <Text style={styles.emailHeaderText} numberOfLines={1}>
                {email || 'No email synced'}
              </Text>
              {isFirebaseAuthenticated && (
                <Text style={styles.verifiedTag}>Verified Account</Text>
              )}
            </View>
          </View>

          {/* 2. Personal Info Form Card (#151716) */}
          <View style={styles.darkFormCard}>
            <Text style={styles.label}>Display Name</Text>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Enter your name"
              placeholderTextColor={C.muted}
              style={styles.input}
            />

            <View style={styles.labelRow}>
              <Text style={styles.label}>Email Address</Text>
              {isFirebaseAuthenticated && (
                <Text style={styles.lockedTag}>Firebase Auth</Text>
              )}
            </View>
            <TextInput
              value={emailInput}
              onChangeText={setEmailInput}
              placeholder="Enter your email"
              placeholderTextColor={C.muted}
              keyboardType="email-address"
              autoCapitalize="none"
              editable={!isFirebaseAuthenticated}
              style={[styles.input, isFirebaseAuthenticated && styles.inputDisabled]}
            />

            <Text style={styles.label}>Phone Number</Text>
            <TextInput
              value={phoneInput}
              onChangeText={setPhoneInput}
              placeholder="+880 1XXX-XXXXXX"
              placeholderTextColor={C.muted}
              keyboardType="phone-pad"
              style={styles.input}
            />

            <Text style={styles.label}>Home / Location</Text>
            <TextInput
              value={locationInput}
              onChangeText={setLocationInput}
              placeholder="Dhaka, Bangladesh"
              placeholderTextColor={C.muted}
              style={styles.input}
            />

            <Pressable onPress={handleSave} disabled={saving} style={styles.saveBtn}>
              <Text style={styles.saveBtnText}>{saving ? 'Saving...' : 'Save Profile'}</Text>
            </Pressable>
          </View>

          {/* 3. Account Action — Sign Out */}
          <Pressable onPress={handleSignOut} style={styles.signOutCard}>
            <Text style={styles.signOutText}>Sign Out</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 20, paddingTop: 12, gap: 18 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  backBtn: { paddingVertical: 6 },
  backText: { ...Typography.body.semiBold, color: C.lime, fontSize: 13 },
  authBtn: {
    backgroundColor: C.surfaceDark,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  authBtnText: { ...Typography.body.bold, color: C.textLight, fontSize: 11 },
  pageTitle: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 28, letterSpacing: -0.5 },

  // Violet Header Card
  violetHeaderCard: {
    backgroundColor: C.violet,
    borderRadius: 24,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 16,
  },
  avatarWrap: { position: 'relative' },
  avatarCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(0,0,0,0.28)',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: { width: '100%', height: '100%' },
  avatarInitials: { ...Typography.heading.bold, color: C.lime, fontSize: 24 },
  editBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: C.lime,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBadgeText: { color: C.textDark, fontSize: 12, fontWeight: '700' },
  displayName: { ...Typography.heading.bold, color: C.textLight, fontSize: 20 },
  emailHeaderText: { ...Typography.body.regular, color: '#EDE9FE', fontSize: 12, marginTop: 2 },
  verifiedTag: { ...Typography.body.bold, color: C.lime, fontSize: 10, marginTop: 5, letterSpacing: 0.4 },

  // Dark Form Card
  darkFormCard: {
    backgroundColor: C.surfaceDark,
    borderRadius: 24,
    padding: 20,
    gap: 10,
  },
  labelRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  label: { ...Typography.body.semiBold, color: C.muted, fontSize: 11 },
  lockedTag: { ...Typography.body.bold, color: C.lime, fontSize: 10 },
  input: {
    backgroundColor: C.bg,
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: C.textLight,
    ...Typography.body.regular,
    fontSize: 13,
    marginBottom: 4,
  },
  inputDisabled: { color: C.muted, opacity: 0.8 },
  saveBtn: {
    backgroundColor: C.lime,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  saveBtnText: { ...Typography.body.bold, color: C.textDark, fontSize: 14 },

  // Sign Out
  signOutCard: {
    backgroundColor: '#2A1215',
    borderRadius: 18,
    paddingVertical: 14,
    alignItems: 'center',
  },
  signOutText: { ...Typography.body.bold, color: C.red, fontSize: 14 },
});
