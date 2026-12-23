import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.unbound.story',
  appName: '未完',
  loggingBehavior: 'none',
  webDir: 'dist',
  ios: {
    contentInset: 'never',
    scheme: 'Unbound',
  },
  android: {
    allowMixedContent: true,
    backgroundColor: '#F3F0EA',
  },
  plugins: {
    CapacitorSQLite: {
      iosDatabaseLocation: 'Library/CapacitorDatabase',
      iosIsEncryption: false,
      androidIsEncryption: false,
    },
  },
};

export default config;
