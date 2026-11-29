<script lang="ts">
 import FeaturePage from "$lib/components/FeaturePage.svelte";
 import Assistant from '$lib/live/Assistant.svelte';
 import {isServer,serverSession} from '$lib/live/client';
</script>
{#if isServer&&$serverSession?.authenticated&&$serverSession?.ready}<Assistant/>{:else}<FeaturePage feature="assistant" />{/if}
