import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

export const server = setupServer(
  http.get('*/api/health', () => HttpResponse.json({ status: 'ok', service: 'city-weather-explorer' })),
  http.post('*/api/attractions/photo', async ({ request }) => {
    const body = await request.json() as { placeId: string }
    return HttpResponse.json({ placeId: body.placeId, photo: null })
  }),
)
