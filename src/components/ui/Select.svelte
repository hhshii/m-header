<script lang="ts">
  let { label, value, choices, disabled, change }: {
    label: string; value: string; choices: string[]; disabled?: string; change: (value: string) => void;
  } = $props();
</script>

<select aria-label={label} {value} class="shrink-0 @max-[431px]:grow" onchange={event => change(event.currentTarget.value)}>
  {#each choices as choice}<option value={choice} disabled={choice === disabled}>{choice}</option>{/each}
</select>
