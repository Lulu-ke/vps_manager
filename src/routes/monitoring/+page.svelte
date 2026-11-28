<script lang="ts">
 import FeaturePage from '$lib/components/FeaturePage.svelte';
 import Monitoring from '$lib/live/Monitoring.svelte';
 import {isServer,serverSession} from '$lib/live/client';
</script>
{#if isServer&&$serverSession?.authenticated&&$serverSession.ready}<Monitoring/>{:else}<FeaturePage feature="monitoring" />{/if}
