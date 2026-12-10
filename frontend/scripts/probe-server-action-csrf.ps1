# Probes the Server Action CSRF gate on the login endpoint.
#
# Next compares the `Origin` host against `x-forwarded-host` (or `host`) before it runs
# any action. A tunnel forwards its own host, so the two disagree and the action is
# aborted with "Invalid Server Actions request." - which is what a login submission
# hits, and why it reads as a wrong-password error.
#
# This sends the same shape of request a browser would, with a deliberately unusable
# action id: the CSRF check runs *before* the id is resolved, so whatever the response
# says about the id, whether it is a CSRF rejection is decided first. That makes the
# two outcomes distinguishable without any real credentials.
param(
    [string]$BaseUrl = 'http://127.0.0.1:3000',
    [string]$Path = '/auth/login'
)

$origin = 'https://lh6m01xg-3000.uks1.devtunnels.ms'

function Try-Action {
    param(
        [string]$Label,
        [hashtable]$Headers,
        [string]$ContentType = 'text/plain;charset=UTF-8'
    )

    # `text/plain` is what Next's client sends for a fetched action. A URL-encoded
    # body cannot reach the CSRF gate at all: `handleAction` bails out with
    # `type: 'not-found'` for `isURLEncodedAction && isFetchAction`
    # (action-handler.js:376-384), which is a 404 page and says nothing about CSRF.
    $body = '[{"email":"probe@example.invalid","password":"not-a-real-password"}]'
    $h = @{
        'Content-Type' = $ContentType
        'Next-Action'  = '0'.PadLeft(40, 'a')
        'Accept'       = 'text/x-component'
    }
    foreach ($k in $Headers.Keys) { $h[$k] = $Headers[$k] }

    try {
        $r = Invoke-WebRequest ($BaseUrl + $Path) -Method Post -TimeoutSec 45 -UseBasicParsing -Headers $h -Body $body -ErrorAction Stop
        "  {0,-52} -> {1}" -f $Label, $r.StatusCode
        if ($r.Content -match 'Invalid Server Actions request') { "      body contains: Invalid Server Actions request" }
    } catch {
        $code = $_.Exception.Response.StatusCode.value__
        $text = ''
        try {
            $sr = New-Object System.IO.StreamReader($_.Exception.Response.GetResponseStream())
            $text = $sr.ReadToEnd()
        } catch {}
        $flat = ($text -replace '\s+', ' ')
        $verdict = if ($flat -match 'Invalid Server Actions request') { 'CSRF REJECTED' }
                   elseif ($flat -match 'Failed to find Server Action|Server Action .* not found|NEXT_ACTION_NOT_FOUND') { 'CSRF PASSED (id unresolved instead)' }
                   elseif ($flat -match '<!DOCTYPE html') { 'page render (did not reach the action handler)' }
                   else { 'other' }
        "  {0,-52} -> {1}   {2}" -f $Label, $(if ($code) { $code } else { 'error' }), $verdict
        if ($flat) { "      body: " + $flat.Substring(0, [Math]::Min(130, $flat.Length)) }
    }
}

"=== Server Action CSRF gate, origin = the tunnel host ==="
Try-Action 'x-forwarded-host differs (a proxy/tunnel)' @{ Origin = $origin; 'x-forwarded-host' = '127.0.0.1:3000' }
Try-Action 'x-forwarded-host matches origin (control)' @{ Origin = $origin; 'x-forwarded-host' = 'lh6m01xg-3000.uks1.devtunnels.ms' }
Try-Action 'no origin header (control)' @{ 'x-forwarded-host' = '127.0.0.1:3000' }
