<script lang="ts">
  import Clock3Icon from '@lucide/svelte/icons/clock-3';
  import CookieIcon from '@lucide/svelte/icons/cookie';
  import GlobeIcon from '@lucide/svelte/icons/globe';
  import Trash2Icon from '@lucide/svelte/icons/trash-2';
  import { Input } from '@/components/ui/input/index.js';
  import SelectControl from '@/components/ui/Select.svelte';
  import Button from '@/components/ui/Button.svelte';
  import Checkbox from '@/components/ui/Checkbox.svelte';
  import Badge from '@/components/ui/Badge.svelte';
  import { getCurrentHostRegex } from '@/lib/current-host';
  import { isRequestHeaderAppendSupported } from '@/lib/dnr';
  import { REQUEST_METHODS, requestMethodLabel } from '@/lib/request-methods';
  import { RESOURCE_TYPES, resourceTypeLabel } from '@/lib/resource-types';
  import type {
    CookieEntry,
    DomainFilter,
    HeaderGroup,
    HeaderOperation,
    RequestHeaderEntry,
    UrlFilter,
    UrlRedirect,
  } from '@/lib/types';
  import {
    isNamedHeader,
    patchItem,
    toggleResourceType,
    upsertNamedHeader,
  } from './editor-utils';

  type Props = {
    kind:
      | 'headers'
      | 'cookies'
      | 'cookie-shortcuts'
      | 'csp'
      | 'filters'
      | 'redirects'
      | 'domains'
      | 'scopes'
      | 'methods'
      | 'resources'
      | 'auto-off';
    group: HeaderGroup;
    issues: Map<string, string>;
    now: number;
    headerTarget?: 'request' | 'response';
    onchange: (group: HeaderGroup, coalesceKey?: string) => void;
    onCurrentHost?: (groupId: string, filterId: string, pattern: string) => void;
    onerror?: (message: string) => void;
  };

  let {
    kind,
    group,
    issues,
    now,
    headerTarget = 'request',
    onchange,
    onCurrentHost,
    onerror,
  }: Props = $props();

  function patchGroup(patch: Partial<HeaderGroup>, coalesceKey?: string) {
    onchange({ ...group, ...patch }, coalesceKey);
  }

  function issue(id: string): string | undefined {
    return issues.get(id);
  }

  function errorId(id: string): string {
    return `row-error-${id}`;
  }

  function updateHeaders(items: RequestHeaderEntry[], coalesceKey?: string) {
    patchGroup(
      headerTarget === 'request' ? { requestHeaders: items } : { responseHeaders: items },
      coalesceKey,
    );
  }

  async function useCurrentHost(filter: UrlFilter) {
    try {
      const pattern = await getCurrentHostRegex();
      if (!pattern) {
        onerror?.('Current tab does not have an HTTP(S) hostname.');
        return;
      }
      onerror?.('');
      onCurrentHost?.(group.id, filter.id, pattern);
    } catch (error) {
      onerror?.(error instanceof Error ? error.message : String(error));
    }
  }

  function autoOffLabel(autoOffAt: number | undefined, currentNow: number): string {
    if (!autoOffAt || autoOffAt <= currentNow) return 'Expired';
    const minutes = Math.max(1, Math.ceil((autoOffAt - currentNow) / 60_000));
    return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} remaining`;
  }

  function isNameIssue(message: string | undefined): boolean {
    return Boolean(message && /(header name|append|cookie name|directive)/i.test(message));
  }

  function isValueIssue(message: string | undefined): boolean {
    return Boolean(message && !isNameIssue(message));
  }

  function isSourceIssue(message: string | undefined): boolean {
    return Boolean(message && /source/i.test(message));
  }
</script>

{#if kind === 'headers'}
  {@const headers = headerTarget === 'request' ? group.requestHeaders : group.responseHeaders}
  {@const targetLabel = headerTarget === 'request' ? 'request header' : 'response header'}
  <div class="rule-table">
    {#each headers as header, index (header.id)}
      {@const rowError = issue(header.id)}
      {@const errId = errorId(header.id)}
      {@const rowLabel = header.name.trim() || `${targetLabel} ${index + 1}`}
      {@const showAllowEmpty =
        header.operation !== 'remove' && (!header.value.trim() || Boolean(header.allowEmptyValue))}
      <div
        class="rule-row header-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!header.enabled}
        aria-disabled={!header.enabled ? 'true' : undefined}
        data-row-id={header.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={header.enabled}
          onchange={(enabled) => updateHeaders(patchItem(headers, header.id, { enabled }))}
        />
        <Input
          class="field-control mono-field name-field"
          aria-label="Header name"
          aria-invalid={isNameIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="Header name"
          spellcheck="false"
          value={header.name}
          oninput={(event) =>
            updateHeaders(
              patchItem(headers, header.id, {
                name: event.currentTarget.value,
                ...(headerTarget === 'request' &&
                header.operation === 'append' &&
                !isRequestHeaderAppendSupported(event.currentTarget.value)
                  ? { operation: 'set' as const }
                  : {}),
              }),
              `header-name:${header.id}`,
            )}
        />
        <SelectControl
          class="field-control op-field"
          ariaLabel="Header operation"
          value={header.operation}
          onchange={(value) =>
            updateHeaders(patchItem(headers, header.id, { operation: value as HeaderOperation }))}
          options={[
            { value: 'set', label: 'set' },
            {
              value: 'append',
              label: 'append',
              disabled: headerTarget === 'request' && !isRequestHeaderAppendSupported(header.name),
            },
            { value: 'remove', label: 'remove' },
          ]}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="Header value"
          aria-invalid={isValueIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder={header.operation === 'remove' ? 'No value needed' : 'Value'}
          spellcheck="false"
          value={header.value}
          disabled={header.operation === 'remove'}
          oninput={(event) =>
            updateHeaders(
              patchItem(headers, header.id, { value: event.currentTarget.value }),
              `header-value:${header.id}`,
            )}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() => updateHeaders(headers.filter((item) => item.id !== header.id))}
        >
          <Trash2Icon size={15} />
        </Button>

        {#if showAllowEmpty}
          <label class="row-option">
            <Checkbox
              ariaLabel={`Allow empty value for ${rowLabel}`}
              checked={Boolean(header.allowEmptyValue)}
              onchange={(allowEmptyValue) =>
                updateHeaders(patchItem(headers, header.id, { allowEmptyValue }))}
            />
            <span>Allow empty value</span>
          </label>
        {/if}

        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'filters'}
  <div class="rule-table">
    {#each group.filters as filter, index (filter.id)}
      {@const rowError = issue(filter.id)}
      {@const errId = errorId(filter.id)}
      {@const rowLabel = filter.pattern.trim() || `URL filter ${index + 1}`}
      <div
        class="rule-row filter-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!filter.enabled}
        aria-disabled={!filter.enabled ? 'true' : undefined}
        data-row-id={filter.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={filter.enabled}
          onchange={(enabled) =>
            patchGroup({ filters: patchItem(group.filters, filter.id, { enabled }) })}
        />
        <SelectControl
          class="field-control op-field"
          ariaLabel="URL match mode"
          value={filter.matchType || 'contains'}
          onchange={(value) =>
            patchGroup({
              filters: patchItem(group.filters, filter.id, {
                matchType: value as UrlFilter['matchType'],
              }),
            })}
          options={[
            { value: 'contains', label: 'contains' },
            { value: 'regex', label: 'regex' },
          ]}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="URL filter"
          aria-invalid={rowError ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="example.com/api"
          spellcheck="false"
          value={filter.pattern}
          oninput={(event) =>
            patchGroup(
              {
                filters: patchItem(group.filters, filter.id, {
                  pattern: event.currentTarget.value,
                }),
              },
              `filter:${filter.id}`,
            )}
        />
        <Button
          kind="ghost"
          icon
          class="row-host-action"
          ariaLabel="Use current tab host regex"
          onclick={() => void useCurrentHost(filter)}
        >
          <GlobeIcon size={15} />
        </Button>
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({ filters: group.filters.filter((item) => item.id !== filter.id) })}
        >
          <Trash2Icon size={15} />
        </Button>
        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'redirects'}
  <div class="rule-table">
    {#if !group.filters.some((filter) => filter.enabled && filter.pattern.trim()) && !group.redirects.some((redirect) => redirect.sourcePattern?.trim())}
      <p class="section-note">Add a URL filter or source pattern before this redirect can run.</p>
    {/if}
    {#each group.redirects as redirect, index (redirect.id)}
      {@const rowError = issue(redirect.id)}
      {@const errId = errorId(redirect.id)}
      {@const rowLabel = redirect.targetUrl.trim() || `redirect ${index + 1}`}
      <div
        class="rule-row redirect-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!redirect.enabled}
        aria-disabled={!redirect.enabled ? 'true' : undefined}
        data-row-id={redirect.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={redirect.enabled}
          onchange={(enabled) =>
            patchGroup({ redirects: patchItem(group.redirects, redirect.id, { enabled }) })}
        />
        <SelectControl
          class="field-control op-field"
          ariaLabel="Redirect source mode"
          value={redirect.sourceType || 'contains'}
          onchange={(value) =>
            patchGroup({
              redirects: patchItem(group.redirects, redirect.id, {
                sourceType: value as UrlRedirect['sourceType'],
              }),
            })}
          options={[
            { value: 'contains', label: 'contains' },
            { value: 'regex', label: 'regex' },
          ]}
        />
        <Input
          class="field-control mono-field source-field"
          aria-label="Redirect source pattern"
          aria-invalid={isSourceIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="Source pattern (optional)"
          spellcheck="false"
          value={redirect.sourcePattern || ''}
          oninput={(event) =>
            patchGroup(
              {
                redirects: patchItem(group.redirects, redirect.id, {
                  sourcePattern: event.currentTarget.value,
                }),
              },
              `redirect-src:${redirect.id}`,
            )}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="Redirect target URL"
          aria-invalid={rowError && !isSourceIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="https://example.com/new-path"
          spellcheck="false"
          value={redirect.targetUrl}
          oninput={(event) =>
            patchGroup(
              {
                redirects: patchItem(group.redirects, redirect.id, {
                  targetUrl: event.currentTarget.value,
                }),
              },
              `redirect-target:${redirect.id}`,
            )}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({ redirects: group.redirects.filter((item) => item.id !== redirect.id) })}
        >
          <Trash2Icon size={15} />
        </Button>
        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'cookies'}
  <div class="rule-table">
    {#each [...(group.requestCookies || []).map((cookie) => ({ cookie, target: 'request' as const })), ...(group.responseCookies || []).map((cookie) => ({ cookie, target: 'response' as const }))] as row, index (row.cookie.id)}
      {@const cookie = row.cookie}
      {@const rowError = issue(cookie.id)}
      {@const errId = errorId(cookie.id)}
      {@const rowLabel = cookie.name.trim() || `${row.target} cookie ${index + 1}`}
      <div
        class="rule-row cookie-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!cookie.enabled}
        aria-disabled={!cookie.enabled ? 'true' : undefined}
        data-row-id={cookie.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={cookie.enabled}
          onchange={(enabled) => {
            const key = row.target === 'request' ? 'requestCookies' : 'responseCookies';
            patchGroup({ [key]: patchItem(group[key] || [], cookie.id, { enabled }) });
          }}
        />
        <SelectControl
          class="field-control target-field"
          ariaLabel="Cookie target"
          value={row.target}
          onchange={(value) => {
            const request = (group.requestCookies || []).filter((item) => item.id !== cookie.id);
            const response = (group.responseCookies || []).filter((item) => item.id !== cookie.id);
            if (value === 'request') request.push(cookie);
            else response.push(cookie);
            patchGroup({ requestCookies: request, responseCookies: response });
          }}
          options={[
            { value: 'request', label: 'request' },
            { value: 'response', label: 'response' },
          ]}
        />
        <SelectControl
          class="field-control op-field"
          ariaLabel="Cookie operation"
          value={cookie.operation}
          onchange={(value) => {
            const key = row.target === 'request' ? 'requestCookies' : 'responseCookies';
            patchGroup({
              [key]: patchItem(group[key] || [], cookie.id, {
                operation: value as CookieEntry['operation'],
              }),
            });
          }}
          options={[
            { value: 'append', label: 'append' },
            { value: 'set', label: 'set' },
          ]}
        />
        <Input
          class="field-control mono-field name-field"
          aria-label="Cookie name"
          aria-invalid={isNameIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="Cookie name"
          spellcheck="false"
          value={cookie.name}
          oninput={(event) => {
            const key = row.target === 'request' ? 'requestCookies' : 'responseCookies';
            patchGroup(
              {
                [key]: patchItem(group[key] || [], cookie.id, { name: event.currentTarget.value }),
              },
              `cookie-name:${cookie.id}`,
            );
          }}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="Cookie value"
          aria-invalid={isValueIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="Value"
          spellcheck="false"
          value={cookie.value}
          oninput={(event) => {
            const key = row.target === 'request' ? 'requestCookies' : 'responseCookies';
            patchGroup(
              {
                [key]: patchItem(group[key] || [], cookie.id, { value: event.currentTarget.value }),
              },
              `cookie-value:${cookie.id}`,
            );
          }}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({
              requestCookies: (group.requestCookies || []).filter((item) => item.id !== cookie.id),
              responseCookies: (group.responseCookies || []).filter((item) => item.id !== cookie.id),
            })}
        >
          <Trash2Icon size={15} />
        </Button>
        {#if row.target === 'response'}
          <Input
            class="field-control mono-field attributes-field"
            aria-label="Cookie attributes"
            placeholder="Attributes (e.g. Path=/; HttpOnly; Secure)"
            spellcheck="false"
            value={cookie.attributes}
            oninput={(event) =>
              patchGroup(
                {
                  responseCookies: patchItem(group.responseCookies || [], cookie.id, {
                    attributes: event.currentTarget.value,
                  }),
                },
                `cookie-attr:${cookie.id}`,
              )}
          />
        {/if}
        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'cookie-shortcuts'}
  <div class="rule-table">
    {#each [{ name: 'Cookie', target: 'request' as const, placeholder: 'session=local; debug=true' }, { name: 'Set-Cookie', target: 'response' as const, placeholder: 'session=local; Path=/; HttpOnly' }] as shortcut (shortcut.name)}
      {@const list = shortcut.target === 'request' ? group.requestHeaders : group.responseHeaders}
      {@const header = list.find((item) => isNamedHeader(item, shortcut.name))}
      <div
        class="rule-row shortcut-row"
        class:is-disabled={!header?.enabled}
        aria-disabled={!header?.enabled ? 'true' : undefined}
        data-row-id={header?.id}
      >
        <Checkbox
          ariaLabel={`Enable ${shortcut.name}`}
          checked={header?.enabled || false}
          onchange={(enabled) =>
            patchGroup(
              shortcut.target === 'request'
                ? { requestHeaders: upsertNamedHeader(list, shortcut.name, { enabled }) }
                : { responseHeaders: upsertNamedHeader(list, shortcut.name, { enabled }) },
            )}
        />
        <span class="shortcut-label">
          <CookieIcon size={14} />
          <span>{shortcut.name}</span>
        </span>
        <SelectControl
          class="field-control op-field"
          ariaLabel={`${shortcut.name} operation`}
          value={header?.operation || 'set'}
          onchange={(value) =>
            patchGroup(
              shortcut.target === 'request'
                ? {
                    requestHeaders: upsertNamedHeader(list, shortcut.name, {
                      operation: value as HeaderOperation,
                    }),
                  }
                : {
                    responseHeaders: upsertNamedHeader(list, shortcut.name, {
                      operation: value as HeaderOperation,
                    }),
                  },
            )}
          options={[
            { value: 'set', label: 'set' },
            { value: 'append', label: 'append' },
            { value: 'remove', label: 'remove' },
          ]}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label={`${shortcut.name} value`}
          placeholder={shortcut.placeholder}
          spellcheck="false"
          value={header?.value || ''}
          disabled={header?.operation === 'remove'}
          oninput={(event) =>
            patchGroup(
              shortcut.target === 'request'
                ? {
                    requestHeaders: upsertNamedHeader(list, shortcut.name, {
                      value: event.currentTarget.value,
                    }),
                  }
                : {
                    responseHeaders: upsertNamedHeader(list, shortcut.name, {
                      value: event.currentTarget.value,
                    }),
                  },
              `cookie-shortcut:${shortcut.name}`,
            )}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${shortcut.name} header`}
          disabled={!header}
          onclick={() =>
            patchGroup(
              shortcut.target === 'request'
                ? { requestHeaders: list.filter((item) => !isNamedHeader(item, shortcut.name)) }
                : { responseHeaders: list.filter((item) => !isNamedHeader(item, shortcut.name)) },
            )}
        >
          <Trash2Icon size={15} />
        </Button>
      </div>
    {/each}
  </div>
{:else if kind === 'csp'}
  <div class="rule-table">
    {#each group.cspDirectives || [] as directive, index (directive.id)}
      {@const rowError = issue(directive.id)}
      {@const errId = errorId(directive.id)}
      {@const rowLabel = directive.name.trim() || `CSP directive ${index + 1}`}
      <div
        class="rule-row csp-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!directive.enabled}
        aria-disabled={!directive.enabled ? 'true' : undefined}
        data-row-id={directive.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={directive.enabled}
          onchange={(enabled) =>
            patchGroup({
              cspDirectives: patchItem(group.cspDirectives || [], directive.id, { enabled }),
            })}
        />
        <Input
          class="field-control mono-field name-field"
          aria-label="CSP directive"
          aria-invalid={isNameIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="default-src"
          spellcheck="false"
          value={directive.name}
          oninput={(event) =>
            patchGroup(
              {
                cspDirectives: patchItem(group.cspDirectives || [], directive.id, {
                  name: event.currentTarget.value,
                }),
              },
              `csp-name:${directive.id}`,
            )}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="CSP value"
          aria-invalid={isValueIssue(rowError) ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="'self' https:"
          spellcheck="false"
          value={directive.value}
          oninput={(event) =>
            patchGroup(
              {
                cspDirectives: patchItem(group.cspDirectives || [], directive.id, {
                  value: event.currentTarget.value,
                }),
              },
              `csp-value:${directive.id}`,
            )}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({
              cspDirectives: (group.cspDirectives || []).filter((item) => item.id !== directive.id),
            })}
        >
          <Trash2Icon size={15} />
        </Button>
        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'domains'}
  <div class="rule-table">
    {#each group.domainFilters || [] as filter, index (filter.id)}
      {@const rowError = issue(filter.id)}
      {@const errId = errorId(filter.id)}
      {@const rowLabel = filter.domain.trim() || `domain filter ${index + 1}`}
      <div
        class="rule-row domain-row"
        class:has-error={Boolean(rowError)}
        class:is-disabled={!filter.enabled}
        aria-disabled={!filter.enabled ? 'true' : undefined}
        data-row-id={filter.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={filter.enabled}
          onchange={(enabled) =>
            patchGroup({
              domainFilters: patchItem(group.domainFilters || [], filter.id, { enabled }),
            })}
        />
        <SelectControl
          class="field-control target-field"
          ariaLabel="Domain target"
          value={filter.target}
          onchange={(value) =>
            patchGroup({
              domainFilters: patchItem(group.domainFilters || [], filter.id, {
                target: value as DomainFilter['target'],
              }),
            })}
          options={[
            { value: 'request', label: 'request' },
            { value: 'tab', label: 'tab' },
          ]}
        />
        <SelectControl
          class="field-control op-field"
          ariaLabel="Domain inclusion"
          value={filter.excluded ? 'exclude' : 'include'}
          onchange={(value) =>
            patchGroup({
              domainFilters: patchItem(group.domainFilters || [], filter.id, {
                excluded: value === 'exclude',
              }),
            })}
          options={[
            { value: 'include', label: 'include' },
            { value: 'exclude', label: 'exclude' },
          ]}
        />
        <Input
          class="field-control mono-field value-field"
          aria-label="Domain"
          aria-invalid={rowError ? 'true' : undefined}
          aria-describedby={rowError ? errId : undefined}
          placeholder="api.example.com"
          spellcheck="false"
          value={filter.domain}
          oninput={(event) =>
            patchGroup(
              {
                domainFilters: patchItem(group.domainFilters || [], filter.id, {
                  domain: event.currentTarget.value,
                }),
              },
              `domain:${filter.id}`,
            )}
        />
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({
              domainFilters: (group.domainFilters || []).filter((item) => item.id !== filter.id),
            })}
        >
          <Trash2Icon size={15} />
        </Button>
        {#if rowError}
          <p id={errId} role="alert" class="row-error">{rowError}</p>
        {/if}
      </div>
    {/each}
  </div>
{:else if kind === 'scopes'}
  <div class="rule-table">
    {#each group.browserFilters || [] as filter, index (filter.id)}
      {@const rowLabel = filter.label || `${filter.type} scope ${index + 1}`}
      <div
        class="rule-row scope-row"
        class:is-disabled={!filter.enabled}
        aria-disabled={!filter.enabled ? 'true' : undefined}
        data-row-id={filter.id}
      >
        <Checkbox
          ariaLabel={`Enable ${rowLabel}`}
          checked={filter.enabled}
          onchange={(enabled) =>
            patchGroup({
              browserFilters: patchItem(group.browserFilters || [], filter.id, { enabled }),
            })}
        />
        <Badge>{filter.type}</Badge>
        <span class="scope-label" title={filter.label}>{filter.label}</span>
        <Button
          kind="dangerGhost"
          icon
          class="row-delete"
          ariaLabel={`Delete ${rowLabel}`}
          onclick={() =>
            patchGroup({
              browserFilters: (group.browserFilters || []).filter((item) => item.id !== filter.id),
            })}
        >
          <Trash2Icon size={15} />
        </Button>
      </div>
    {/each}
  </div>
{:else if kind === 'methods'}
  <div class="choice-grid methods-grid">
    {#each REQUEST_METHODS as method (method)}
      <label class="choice-item">
        <Checkbox
          checked={(group.requestMethods || []).includes(method)}
          onchange={(enabled) => {
            const selected = new Set(group.requestMethods || []);
            if (enabled) selected.add(method);
            else selected.delete(method);
            patchGroup({
              requestMethods: REQUEST_METHODS.filter((item) => selected.has(item)),
            });
          }}
        />
        <span>{requestMethodLabel(method)}</span>
      </label>
    {/each}
  </div>
{:else if kind === 'resources'}
  {@const resourceError = issue(group.id)}
  <div class="choice-wrap" data-row-id={group.id}>
    <div class="choice-grid resource-grid">
      {#each RESOURCE_TYPES as resourceType (resourceType)}
        <label class="choice-item">
          <Checkbox
            checked={group.resourceTypes.includes(resourceType)}
            onchange={(enabled) =>
              patchGroup({
                resourceTypes: toggleResourceType(group.resourceTypes, resourceType, enabled),
              })}
          />
          <span>{resourceTypeLabel(resourceType)}</span>
        </label>
      {/each}
    </div>
    {#if resourceError}
      <p id={errorId(group.id)} role="alert" class="row-error resource-error">{resourceError}</p>
    {/if}
  </div>
{:else if kind === 'auto-off'}
  <div class="auto-off-editor">
    <Clock3Icon size={16} />
    <span class="auto-off-status">{autoOffLabel(group.autoOffAt, now)}</span>
    <div class="auto-off-presets">
      {#each [15, 30, 60] as minutes (minutes)}
        <Button
          kind="secondary"
          size="sm"
          onclick={() => patchGroup({ autoOffAt: Date.now() + minutes * 60_000 })}
        >
          {minutes}m
        </Button>
      {/each}
      <Button kind="ghost" size="sm" onclick={() => patchGroup({ autoOffAt: undefined })}>
        Off
      </Button>
    </div>
  </div>
{/if}
