<script>
import View from '$lib/components/Value.svelte';
import { text as decodeText, attrs, routeHref } from '$lib/runtime/view.js';
import { workspace } from '$lib/runtime/workspace';
import { serverSession } from '$lib/live/client';
let { p = [] } = $props();
const id = $derived(decodeText(p[1]));
const db = $derived(($workspace.controller?.state?.databases || []).find((entry) => String(entry.id) === String(id)));
function open(e) {
  if ($serverSession?.authenticated !== true) return;
  const openTool = window.__vpsOpenDatabaseTool;
  if (typeof openTool !== 'function') return;
  e.preventDefault();
  openTool(id, db?.engine);
}
</script>
<a class="button {decodeText(p[0])}" href={routeHref("#database-tools/"+decodeText(p[1]))} target="_blank" rel="noopener noreferrer" aria-label="{decodeText(p[2])} (opens in a new tab)" onclick={open}><View value={p[3]} /><View value={p[4]} /></a>
