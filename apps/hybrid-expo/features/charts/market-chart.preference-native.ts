import AsyncStorage from '@react-native-async-storage/async-storage';
import type { PreferenceStorage } from './market-chart.preference-store';

export const chartStorage: PreferenceStorage = {
  async getItem(key) {
    // Native getItem in 2.2 converts an empty string to null. multiGet preserves raw bytes.
    const [entry] = await AsyncStorage.multiGet([key]);
    return entry[1] ?? null;
  },
  setItem: (key, value) => AsyncStorage.setItem(key, value),
  removeItem: key => AsyncStorage.removeItem(key),
};
