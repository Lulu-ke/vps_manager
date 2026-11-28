<script lang="ts">
import FeaturePage from "$lib/components/FeaturePage.svelte";
import SshKeys from "$lib/live/SshKeys.svelte";
import Security from "$lib/live/Security.svelte";
import {page} from "$app/stores";
const tab=$derived($page.params.tab||"keys");
</script>
<FeaturePage feature="access" />
{#if tab==="sessions"}<Security/>{:else}<SshKeys/>{/if}
