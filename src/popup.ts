import { mount } from 'svelte';
import ModHeaderApp from '@/components/mod-header/ModHeaderApp.svelte';
import './index.css';

const target = document.getElementById('root');

if (!target) throw new Error('Popup root element was not found.');

mount(ModHeaderApp, {
  target,
  props: { surface: 'popup' },
});
