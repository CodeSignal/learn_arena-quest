// Added to the Nakama Console's page by the proxy (snippets/nakama-console.conf).
//
// Signs the sandbox's one user in to the console. The sandbox's own API signs
// in with the administrator's password, which never leaves the server, and
// hands back the session; this puts it where the console keeps its session.
// With AUTO_SIGN_IN=false the call answers "not found" and the console asks
// for a sign-in as usual.
//
// The call is synchronous on purpose: the console reads its session the
// moment its own code starts, which is right after this script.
(function () {
  try {
    var request = new XMLHttpRequest();
    request.open('POST', '/workspace-api/sign-in/nakama', false);
    request.send();
    if (request.status !== 200) {
      return;
    }
    var token = JSON.parse(request.responseText).token;
    if (typeof token !== 'string' || token === '') {
      return;
    }
    // A session from an earlier sandbox on this address would be refused.
    window.sessionStorage.removeItem('SESSION_TOKENS');
    window.localStorage.setItem(
      'SESSION_TOKENS',
      JSON.stringify({ accessToken: token, refreshToken: null }),
    );
  } catch {
    // Storage is blocked or the call failed: the console asks for a sign-in.
  }
})();
