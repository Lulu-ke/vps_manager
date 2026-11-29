<script lang="ts">
import FeaturePage from "$lib/components/FeaturePage.svelte";
import ServerSettings from '$lib/live/ServerSettings.svelte';
import {isServer} from '$lib/live/client';
import {page} from '$app/state';
</script>
{#if isServer && ['server','security','setup','backups','ai'].includes(page.params.section||'')}<ServerSettings section={page.params.section||'server'} />{:else}<FeaturePage feature="settings" />{/if}
