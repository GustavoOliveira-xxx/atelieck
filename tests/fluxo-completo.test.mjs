import { test } from 'node:test'
import { flow } from './fluxo.mjs'

test('sequência final com movimento completo', () => flow('completo'))
