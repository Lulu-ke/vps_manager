<script lang="ts">
 let {id,label,name,value=$bindable(''),login=false}:{id:string;label:string;name:string;value?:string;login?:boolean}=$props();
 let shown=$state(false);
</script>
<div class="field"><label for={id}>{label}</label><div class="credential-input"><input {id} {name} bind:value type={shown?'text':'password'} data-secret-field autocomplete={login?'current-password':'new-password'} minlength={login?undefined:12} maxlength="128" required><button class="icon-button" type="button" onclick={()=>shown=!shown} aria-label={(shown?'Hide ':'Show ')+label.toLowerCase()} aria-pressed={shown}><svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/></svg></button></div></div>
