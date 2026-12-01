import assert from 'node:assert/strict'
import { test } from 'node:test'
import buildGeoserverUrl from '../src/lib/build-geoserver-url.js'

test('buildGeoserverUrl encodes parameters in the given order', () => {
  assert.equal(
    buildGeoserverUrl({
      url: 'https://example.org/wms',
      service: 'WMS',
      request: 'GetMap',
      layers: 'a b',
    }),
    'https://example.org/wms?service=WMS&request=GetMap&width=256&height=256&layers=a%20b',
  )
})

test('buildGeoserverUrl returns undefined without service or request', () => {
  assert.equal(buildGeoserverUrl({ url: 'https://example.org/wms', service: 'WMS' }), undefined)
})
