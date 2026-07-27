import type { RequestMethod } from './types';

export const REQUEST_METHODS: RequestMethod[] = [
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'options',
  'head',
  'connect',
  'other',
];

export function requestMethodLabel(method: RequestMethod): string {
  return method.toUpperCase();
}
