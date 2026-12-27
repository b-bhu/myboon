import { Platform } from 'react-native';
import { installThrowIfAborted } from './lib/abort-signal';

if (Platform.OS !== 'web') {
  installThrowIfAborted(AbortSignal.prototype);
  const { install } = require('react-native-quick-crypto');
  install();
}
