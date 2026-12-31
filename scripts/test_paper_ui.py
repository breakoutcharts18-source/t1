"""Isolated browser check with an ephemeral key. No Telegram or real trade data."""
import base64
import functools
import http.server
import json
import os
import subprocess
import threading

from playwright.sync_api import expect, sync_playwright


class SilentHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def encrypted_example(secret):
    source = """
      import {seal,keys} from './ui/paper/lock.mjs';
      import {empty} from './scripts/paper/books.mjs';
      const key = await keys(process.env.EXAMPLE_KEY);
      const s = empty(Date.now());
      const row = {lab:'ALPHA', symbol:'TESTEQ', qty:30, entryDate:'2026-12-28',
        entry:100.02, stop:94.01, mark:105, setup:'VCP', regime:'Strong'};
      s.swing.date = s.alpha.date = '2026-12-30';
      s.alpha.open = [row];
      s.events = [{...row, symbol:'SAMPLE', day:'2026-12-30', side:'SELL', price:115,
        reason:'Exit', strategy:'VCP', net:445, netPct:14.82, delivery:'sent'}];
      s.status = {swing:'Filtered simulation',alpha:'Next-open simulation'};
      s.telegram = {chat:123,status:'Paired',welcome:'sent',username:'T1DemoBot'};
      console.log(JSON.stringify([key.command,Buffer.from(await seal(s,key.aes)).toString('base64')]));
    """
    command, data = json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', source], env={**os.environ, 'EXAMPLE_KEY': secret}))
    return command, base64.b64decode(data)


def check(browser, url, width):
    page = browser.new_page(viewport={'width': width, 'height': 844})
    errors, paths = [], []
    data = None

    def intercept(route):
        paths.append(route.request.url)
        route.fulfill(status=200 if data else 404, headers={'Access-Control-Allow-Origin': '*'},
                      body=data or b'missing')

    page.route('https://raw.githubusercontent.com/**', intercept)
    page.on('pageerror', lambda _: errors.append('page error'))
    page.goto(url)
    expect(page.locator('#generate')).to_be_enabled()
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    page.locator('#generate').click()
    expect(page.locator('#copyCommand')).to_be_visible()
    key = page.locator('#key').input_value()
    pairing = page.locator('#command').text_content()
    assert len(key) == 43 and key not in pairing
    # Recover the command after leaving setup, before GitHub has saved any history.
    page.reload()
    expect(page.locator('#generate')).to_be_enabled()
    page.locator('#key').fill(pairing)
    page.locator('#unlock').click()
    expect(page.locator('#notice')).to_contain_text('43-character')
    expect(page.locator('#copyCommand')).to_be_hidden()
    page.locator('#key').fill('  ' + key + ' ')
    page.locator('#unlock').click()
    expect(page.locator('#copyCommand')).to_be_visible()
    assert page.locator('#command').text_content() == pairing
    assert page.locator('#key').input_value() == key
    expected, data = encrypted_example(key)
    assert expected == pairing
    page.locator('#unlock').click()
    expect(page.locator('#desk')).to_be_visible()
    assert 'TESTEQ' in page.inner_text('#tables')
    assert '445' in page.inner_text('#stats')
    assert 'Private and group alerts off' in page.inner_text('#health')
    assert 'Telegram channel · Not linked · Alerts paused' in page.inner_text('#health')
    assert '/t1channel @ChannelUsername' in page.inner_text('#health')
    assert '/t1link' not in page.inner_text('#health')
    assert 'T1DemoBot' not in page.inner_text('#health')
    expect(page.locator('#copyCommand')).to_be_hidden()
    assert page.evaluate('document.documentElement.scrollWidth') <= width
    page.locator('#lab').select_option('Swing')
    assert 'TESTEQ' not in page.inner_text('#tables')
    page.locator('#lab').select_option('ALPHA')
    page.locator('#lock').click()
    assert all(v not in page.content() for v in ['TESTEQ', 'T1DemoBot', key, pairing])
    page.locator('#key').fill('A' * 43)
    page.locator('#unlock').click()
    expect(page.locator('#notice')).to_contain_text('Cannot unlock')
    assert page.evaluate('localStorage.length+sessionStorage.length') == 0
    assert all(key not in u and pairing not in u for u in paths)
    assert not errors
    page.close()
    print('Passed paper journal setup, local decryption, filtering and lock at width', width)


if __name__ == '__main__':
    handler = functools.partial(SilentHandler, directory='_site')
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        with sync_playwright() as pw:
            browser = pw.chromium.launch(headless=True)
            for width in [390, 1280]:
                check(browser, f'http://127.0.0.1:{server.server_port}/paper/', width)
            browser.close()
        server.shutdown()
