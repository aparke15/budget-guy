// The code the fake Supabase "emailed". See packages/testing/src/fake-supabase-control.ts.
var response = http.post(FAKE + '/_fake/sentCode', { body: JSON.stringify([EMAIL]) })
var code = json(response.body).result
if (!code) throw new Error('no code was sent to ' + EMAIL + ': ' + response.body)
output.code = code
