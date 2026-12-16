import express            from "express"
import jose               from "node-jose"
import { expect }         from "@hapi/code"
import BulkDataClient     from "../src/lib/BulkDataClient"
import baseSettings       from "../config/defaults.js"
import { mockServer }     from "./lib"


const MANIFEST = { transactionTime: new Date().toISOString(), output: [] }

/**
 * Mocks the status endpoint to reply with the given responses in order (the
 * last one is repeated) and returns the list of requests it received
 */
function mockStatus(responses: { status: number, body?: any, headers?: Record<string, string> }[])
{
    const requests: { authorization?: string }[] = []
    mockServer.mock("/status", {
        handler: (req, res) => {
            const r = responses[Math.min(requests.length, responses.length - 1)]
            requests.push({ authorization: req.headers.authorization })
            if (r.headers) {
                res.set(r.headers)
            }
            res.status(r.status)
            r.body ? res.json(r.body) : res.end()
        }
    })
    return requests
}

function createClient(statusRetry: Record<string, any> = {}, overrides: Record<string, any> = {})
{
    const client = new BulkDataClient({
        ...baseSettings,
        fhirUrl: mockServer.baseUrl,
        retryAfterMSec: 10,
        statusRetry: { ...baseSettings.statusRetry, maxDelay: 10, ...statusRetry },
        ...overrides
    } as any)

    const retries: any[] = []
    client.on("exportRetry", e => { retries.push(e) })

    const pages: any[] = []
    const wait = () => client.waitForExport({
        statusEndpoint: mockServer.baseUrl + "/status",
        onPage: res => { pages.push(res.body) }
    })

    return { client, retries, pages, wait }
}

describe("Status requests", function() {

    this.timeout(10000)

    it ("retries a 503 response and continues the export", async () => {
        const requests = mockStatus([{ status: 503 }, { status: 503 }, { status: 200, body: MANIFEST }])
        const { retries, pages, wait } = createClient()
        await wait()
        expect(requests.length).to.equal(3)
        expect(pages.length).to.equal(1)
        expect(retries.map(r => [r.attempt, r.code])).to.equal([[1, 503], [2, 503]])
        expect(retries[0].message).to.equal("Unexpected status response 503 Service Unavailable")
        expect(retries[0].limit).to.equal(300)
    })

    it ("gives up after `limit` consecutive failures", async () => {
        const requests = mockStatus([{ status: 503 }])
        const { retries, wait } = createClient({ limit: 2 })
        let errors = 0
        await wait().catch(ex => {
            errors++
            expect(ex.message).to.equal("Unexpected status response 503 Service Unavailable")
        })
        expect(errors).to.equal(1)
        expect(requests.length).to.equal(3)
        expect(retries.length).to.equal(2)
    })

    it ("resets the failure count after a successful status response", async () => {
        const requests = mockStatus([
            { status: 503 },
            { status: 202 },
            { status: 503 },
            { status: 202 },
            { status: 200, body: MANIFEST }
        ])
        const { retries, pages, wait } = createClient({ limit: 1 })
        await wait()
        expect(requests.length).to.equal(5)
        expect(pages.length).to.equal(1)
        expect(retries.map(r => r.attempt)).to.equal([1, 1])
    })

    it ("does not retry status codes not in `statusCodes`", async () => {
        const requests = mockStatus([{ status: 404 }, { status: 200, body: MANIFEST }])
        const { retries, wait } = createClient()
        await expect(wait()).to.reject("Unexpected status response 404 Not Found")
        expect(requests.length).to.equal(1)
        expect(retries.length).to.equal(0)
    })

    it ("does not retry if `limit` is 0", async () => {
        const requests = mockStatus([{ status: 503 }, { status: 200, body: MANIFEST }])
        const { retries, wait } = createClient({ limit: 0 })
        await expect(wait()).to.reject("Unexpected status response 503 Service Unavailable")
        expect(requests.length).to.equal(1)
        expect(retries.length).to.equal(0)
    })

    it ("waits as long as Retry-After says, up to `maxDelay`", async () => {
        mockStatus([
            { status: 429, headers: { "retry-after": "0" } },
            { status: 429, headers: { "retry-after": "120" } },
            { status: 429 },
            { status: 200, body: MANIFEST }
        ])
        const { retries, wait } = createClient({ maxDelay: 50 })
        await wait()
        // 0s from Retry-After, 120s capped to 50ms, and 2s backoff capped to 50ms
        expect(retries.map(r => r.delay)).to.equal([0, 50, 50])
    })

    it ("uses an exponential backoff without Retry-After", async () => {
        mockStatus([{ status: 503 }])
        const { client, retries, wait } = createClient({ maxDelay: 60000 })
        // Only wait the first 1s: stop before waiting the 2s of the 2nd retry
        client.on("exportRetry", e => { if (e.attempt === 2) client.abort() })
        await wait().catch(() => {})
        expect(retries.map(r => r.delay)).to.equal([1000, 2000])
    })

    it ("retries network errors", async () => {
        const { client, retries } = createClient({ limit: 2 })
        let error: any
        // Nothing listens on port 1, so the connection is refused
        await client.waitForExport({ statusEndpoint: "http://127.0.0.1:1/status" }).catch(ex => { error = ex })
        expect(error?.code).to.equal("ECONNREFUSED")
        expect(retries.map(r => r.code)).to.equal([null, null])
        expect(retries[0].message).to.startWith("Status request failed: connect ECONNREFUSED")
    })

    it ("stops retrying when aborted", async () => {
        const requests = mockStatus([{ status: 503 }, { status: 200, body: MANIFEST }])
        const { client, retries, pages, wait } = createClient({ maxDelay: 60000 })
        client.on("exportRetry", () => client.abort())
        let rejected = false
        await wait().catch(() => { rejected = true })
        expect(rejected).to.be.true()
        expect(requests.length).to.equal(1)
        expect(retries.length).to.equal(1)
        expect(pages.length).to.equal(0)
    })

    it ("gets a new access token after a 401 response", async () => {

        const tokenRequests: any[] = []
        mockServer.mock({ method: "post", path: "/auth/token" }, {
            bodyParser: express.urlencoded({ extended: true }),
            handler: (req, res) => {
                tokenRequests.push(req.body)
                res.json({
                    access_token: "token-" + tokenRequests.length,
                    expires_in  : 300,
                    token_type  : "bearer"
                })
            }
        })

        const requests = mockStatus([{ status: 401 }, { status: 200, body: MANIFEST }])

        const keystore   = jose.JWK.createKeyStore()
        const generated  = await keystore.generate("EC", "P-384", { alg: "ES384", use: "sig" })
        const privateKey = await jose.JWK.asKey(generated.toJSON(true), "json")

        const { retries, pages, wait } = createClient({}, {
            tokenUrl: mockServer.baseUrl + "/auth/token",
            clientId: "test-client",
            privateKey
        })

        await wait()
        expect(tokenRequests.length).to.equal(2)
        expect(requests.map(r => r.authorization)).to.equal(["Bearer token-1", "Bearer token-2"])
        expect(retries.map(r => r.code)).to.equal([401])
        expect(pages.length).to.equal(1)
    })

    // With --status there is no kick-off, which used to be the only place
    // that set statusEndpoint, so cancelExport(client.statusEndpoint) failed
    // with "Missing `url` property"
    it ("can cancel a resumed export", async () => {
        mockStatus([{ status: 200, body: MANIFEST }])
        let deleted = 0
        mockServer.mock({ method: "delete", path: "/status" }, {
            handler: (req, res) => { deleted++; res.status(202).end() }
        })
        const { client } = createClient()
        await client.run(mockServer.baseUrl + "/status")
        expect(client.statusEndpoint).to.equal(mockServer.baseUrl + "/status")
        await client.cancelExport(client.statusEndpoint!)
        expect(deleted).to.equal(1)
    })
})
