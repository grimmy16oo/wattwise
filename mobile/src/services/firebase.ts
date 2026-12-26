import { getApps, initializeApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import { getStorage } from 'firebase/storage';

const firebaseConfig = {
  apiKey: 'AIzaSyBwf9NanadSyp8igRXKWqPRH_gA9LSmwO8',
  authDomain: 'wattwise-39a17.firebaseapp.com',
  projectId: 'wattwise-39a17',
  storageBucket: 'wattwise-39a17.firebasestorage.app',
  messagingSenderId: '833970093906',
  appId: '1:833970093906:web:cea806557c5f2ef02d048b',
};

const app = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

export const firebaseAuth = getAuth(app);
export const firebaseStorage = getStorage(app);
