const { withAndroidManifest, withDangerousMod, AndroidConfig } = require('expo/config-plugins');
const fs = require('node:fs/promises');
const path = require('node:path');

module.exports = function feedWidget(config) {
  config = withAndroidManifest(config, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    const name = '.FeedWidget';
    app.receiver = (app.receiver ?? []).filter(item => item.$['android:name'] !== name);
    app.receiver.push({
      $: { 'android:name': name, 'android:exported': 'false', 'android:label': 'MyBoon Feed' },
      'intent-filter': [{ action: [{ $: { 'android:name': 'android.appwidget.action.APPWIDGET_UPDATE' } }] }],
      'meta-data': [{ $: { 'android:name': 'android.appwidget.provider', 'android:resource': '@xml/feed_widget_info' } }],
    });
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const base = path.join(mod.modRequest.platformProjectRoot, 'app/src/main');
    const packageName = mod.android.package;
    const raw = process.env.EXPO_PUBLIC_API_BASE_URL || '';
    const url = /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[a-z0-9_-]+)*\/?$/i.test(raw) ? raw.replace(/\/$/, '') : '';
    const files = {
      'feed_widget_info.xml': 'res/xml/feed_widget_info.xml',
      'feed_widget.xml': 'res/layout/feed_widget.xml',
      'FeedWidget.java': 'java/' + packageName.replaceAll('.', '/') + '/FeedWidget.java',
    };
    for (const [source, file] of Object.entries(files)) {
      const target = path.join(base, file);
      const template = await fs.readFile(path.join(__dirname, source), 'utf8');
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, template.replace('PACKAGE_NAME', packageName).replace('PUBLIC_API', url));
    }
    return mod;
  }]);
};
