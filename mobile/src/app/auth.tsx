import { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useRouter } from 'expo-router';

import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile as updateFirebaseProfile,
} from 'firebase/auth';

import { Typography } from '@/constants/typography';
import { useProfile } from '@/contexts/profile-context';
import { firebaseAuth } from '@/services/firebase';

const C = {
  bg: '#0D0E10',
  surfaceDark: '#1A1C1F',
  lime: '#C8F744',
  textLight: '#FFFFFF',
  textDark: '#0D0E10',
  muted: '#8E939B',
  borderDark: '#26292E',
};

export default function AuthScreen({ onDone }: { onDone?: () => void } = {}) {
  const router = useRouter();
  const { updateProfile } = useProfile();

  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!email.trim() || !password.trim() || (mode === 'register' && !name.trim())) {
      Alert.alert('Missing fields', 'Please fill in all required fields.');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        const cred = await signInWithEmailAndPassword(firebaseAuth, email.trim(), password);
        const displayName = cred.user.displayName || email.trim().split('@')[0];
        await updateProfile({ displayName, email: cred.user.email || email.trim() });
        Alert.alert('Signed in', `Welcome back, ${displayName}!`);
        if (onDone) onDone();
        else router.back();
      } else {
        const cred = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password);
        await updateFirebaseProfile(cred.user, { displayName: name.trim() });
        await updateProfile({ displayName: name.trim(), email: cred.user.email || email.trim() });
        Alert.alert('Account Created', 'You are now signed in with Firebase.');
        if (onDone) onDone();
        else router.back();
      }
    } catch (err: any) {
      Alert.alert(
        mode === 'login' ? 'Sign In Failed' : 'Registration Failed',
        err?.message || 'Authentication error.'
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />
      <View style={styles.container}>
        <Pressable onPress={() => (onDone ? onDone() : router.back())} style={styles.backBtn}>
          <Text style={styles.backText}>← Back</Text>
        </Pressable>

        <Text style={styles.title}>{mode === 'login' ? 'Sign In' : 'Create Account'}</Text>
        <Text style={styles.subtitle}>Sync your WattWise profile with the backend.</Text>

        <View style={styles.card}>
          {mode === 'register' && (
            <TextInput
              value={name}
              onChangeText={setName}
              placeholder="Full Name"
              placeholderTextColor={C.muted}
              style={styles.input}
            />
          )}
          <TextInput
            value={email}
            onChangeText={setEmail}
            placeholder="Email Address"
            placeholderTextColor={C.muted}
            keyboardType="email-address"
            autoCapitalize="none"
            style={styles.input}
          />
          <TextInput
            value={password}
            onChangeText={setPassword}
            placeholder="Password"
            placeholderTextColor={C.muted}
            secureTextEntry
            style={styles.input}
          />

          <Pressable onPress={handleSubmit} disabled={loading} style={styles.submitBtn}>
            {loading ? (
              <ActivityIndicator color={C.textDark} />
            ) : (
              <Text style={styles.submitText}>
                {mode === 'login' ? 'Sign In' : 'Create Account'}
              </Text>
            )}
          </Pressable>
        </View>

        <Pressable onPress={() => setMode(mode === 'login' ? 'register' : 'login')}>
          <Text style={styles.switchText}>
            {mode === 'login' ? "Don't have an account? Sign Up" : 'Already have an account? Sign In'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: C.bg },
  container: { flex: 1, paddingHorizontal: 22, paddingTop: 16, gap: 16 },
  backBtn: { alignSelf: 'flex-start' },
  backText: { ...Typography.body.semiBold, color: C.lime, fontSize: 13 },
  title: { ...Typography.heading.extraBold, color: C.textLight, fontSize: 28 },
  subtitle: { ...Typography.body.regular, color: C.muted, fontSize: 12 },
  card: {
    backgroundColor: C.surfaceDark,
    borderRadius: 20,
    padding: 18,
    borderWidth: 1,
    borderColor: C.borderDark,
    gap: 12,
  },
  input: {
    backgroundColor: C.bg,
    borderWidth: 1,
    borderColor: C.borderDark,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: C.textLight,
    ...Typography.body.regular,
    fontSize: 13,
  },
  submitBtn: {
    backgroundColor: C.lime,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 4,
  },
  submitText: { ...Typography.body.bold, color: C.textDark, fontSize: 14 },
  switchText: { ...Typography.body.semiBold, color: C.lime, fontSize: 12, textAlign: 'center' },
});
