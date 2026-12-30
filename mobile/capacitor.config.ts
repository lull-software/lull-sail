import type { CapacitorConfig } from '@capacitor/cli';

export default {
	appId: 'software.lull.sail',
	appName: 'Lull Sail',
	webDir: 'dist',
	backgroundColor: '#0a0a0b',
	// Capacitor logs every call to a plugin, and those hold what the user said.
	loggingBehavior: 'none',
	ios: { contentInset: 'never' },
	plugins: { SystemBars: { style: 'DARK', insetsHandling: 'css' } }
} satisfies CapacitorConfig;
