import { mount } from 'svelte';
import ModHeaderApp from '@/components/mod-header/ModHeaderApp.svelte';
import { applyThemePreference, getCachedThemePreference } from '@/lib/theme';
import './index.css';

applyThemePreference(getCachedThemePreference());

const target = document.getElementById('root');

if (!target) throw new Error('Popup root element was not found.');

mount(ModHeaderApp, {
  target,
  props: { surface: 'popup' },
});
