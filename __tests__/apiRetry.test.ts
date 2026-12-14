import { serviceM8Request, getRecordOrNull } from '../nodes/ServiceM8JobCreation/helpers/api';

jest.mock('n8n-workflow', () => {
	const actual = jest.requireActual('n8n-workflow');
	return { ...actual, sleep: jest.fn(() => Promise.resolve()) };
});

function httpError(status: number, message = 'x', headers: Record<string, string> = {}) {
	return { message: `Request failed with status code ${status}`, httpCode: String(status), cause: { response: { status, data: { message }, headers } } };
}

function mockContext(responses: Array<unknown | Error | object>) {
	const calls: unknown[] = [];
	const ctx: any = {
		getNode: () => ({ id: 'n', name: 'SM8', type: 't', typeVersion: 1, position: [0, 0], parameters: {} }),
		helpers: {
			httpRequestWithAuthentication: jest.fn(async (_cred: string, opts: unknown) => {
				calls.push(opts);
				const next = responses.shift();
				if (next && typeof next === 'object' && 'cause' in (next as object)) throw next;
				return next;
			}),
		},
	};
	return { ctx, calls };
}

describe('serviceM8Request retries', () => {
	it('retries a GET on 429 and 503, then succeeds', async () => {
		const { ctx, calls } = mockContext([httpError(429, 'slow down', { 'retry-after': '1' }), httpError(503), ['ok']]);
		await expect(serviceM8Request(ctx, { endpoint: '/api_1.0/job.json' })).resolves.toEqual(['ok']);
		expect(calls).toHaveLength(3);
	});

	it('does not retry a 400 and surfaces the ServiceM8 message', async () => {
		const { ctx, calls } = mockContext([httpError(400, 'Job status is not valid')]);
		await expect(
			serviceM8Request(ctx, { method: 'POST', endpoint: '/api_1.0/job.json', retry: 'safe' }),
		).rejects.toMatchObject({ message: expect.stringContaining('Job status is not valid'), httpCode: '400' });
		expect(calls).toHaveLength(1);
	});

	it('never retries an email on a 500 (it may have been sent), but does on 429', async () => {
		const a = mockContext([httpError(500)]);
		await expect(
			serviceM8Request(a.ctx, { method: 'POST', endpoint: '/platform_service_email', retry: 'rejectedOnly' }),
		).rejects.toBeDefined();
		expect(a.calls).toHaveLength(1);

		const b = mockContext([httpError(429), { ok: true }]);
		await expect(
			serviceM8Request(b.ctx, { method: 'POST', endpoint: '/platform_service_email', retry: 'rejectedOnly' }),
		).resolves.toEqual({ ok: true });
		expect(b.calls).toHaveLength(2);
	});

	it('does not retry a plain POST by default', async () => {
		const { ctx, calls } = mockContext([httpError(502)]);
		await expect(serviceM8Request(ctx, { method: 'POST', endpoint: '/x' })).rejects.toBeDefined();
		expect(calls).toHaveLength(1);
	});

	it('gives up after 4 attempts', async () => {
		const { ctx, calls } = mockContext([httpError(503), httpError(503), httpError(503), httpError(503), ['never']]);
		await expect(serviceM8Request(ctx, { endpoint: '/x' })).rejects.toMatchObject({ httpCode: '503' });
		expect(calls).toHaveLength(4);
	});

	it('getRecordOrNull returns null on 404 and throws other errors', async () => {
		await expect(getRecordOrNull(mockContext([httpError(404)]).ctx, 'job', 'u')).resolves.toBeNull();
		await expect(getRecordOrNull(mockContext([httpError(401)]).ctx, 'job', 'u')).rejects.toBeDefined();
	});
});
