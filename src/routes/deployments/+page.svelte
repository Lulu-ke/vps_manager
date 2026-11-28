<script lang="ts">
import FeaturePage from "$lib/components/FeaturePage.svelte";
import Deployments from "$lib/live/Deployments.svelte";
import Applications from "$lib/live/Applications.svelte";
</script>
<FeaturePage feature="deployments" />
<Deployments />
<Applications />
