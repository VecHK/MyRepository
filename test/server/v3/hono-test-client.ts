import http from 'node:http'
import request from 'supertest'
import { getRequestListener } from '@hono/node-server'

import type { ApiApp } from '../../../src/server/api'

/**
 * Give supertest a Node listener plus the Hono Node bindings. Calling
 * `app.request()` directly would skip c.env.incoming, which the multipart
 * upload path needs.
 */
export function hono_request(app: ApiApp) {
  return request(http.createServer(getRequestListener(app.fetch)))
}
