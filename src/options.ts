import { mount } from 'svelte';
import ModHeaderApp from '@/components/mod-header/ModHeaderApp.svelte';
import { applyThemePreference, getCachedThemePreference } from '@/lib/theme';
import './index.css';

applyThemePreference(getCachedThemePreference());

document.body.classList.add('options-body');

const target = document.getElementById('root');

if (!target) throw new Error('Options root element was not found.');

mount(ModHeaderApp, {
  target,
  props: { surface: 'options' },
});
