import { mount } from 'svelte';
import ModHeaderApp from '@/components/mod-header/ModHeaderApp.svelte';
import { EditorSession } from '@/components/mod-header/editor-session.svelte';
import { applyThemePreference, getCachedThemePreference } from '@/lib/theme';
import './index.css';

applyThemePreference(getCachedThemePreference());
const surface = document.documentElement.classList.contains('popup-page') ? 'popup' : 'options';
const session = new EditorSession();
await session.initialize(surface === 'popup');
mount(ModHeaderApp, { target: document.getElementById('root')!, props: { surface, session } });
