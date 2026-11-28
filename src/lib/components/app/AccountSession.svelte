<script>
import View from '$lib/components/Value.svelte';
export let p = [];
</script>
<div class="connection-person"><span class="profile-avatar" style="width:43px;height:43px"><View value={p[3]} /></span><div><h3><View value={p[0]} /></h3><p class="small muted"><View value={p[1]} /></p></div></div><div class="info-strip neutral"><View value={p[2]} />Sessions are enforced by the control service and expire after 30 minutes of inactivity or 8 hours. Signing out revokes this session on the server immediately.</div>
