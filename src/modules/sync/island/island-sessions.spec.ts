import { newNonce, seal, sealed } from './island-seal';
import { IslandSessions } from './island-sessions';

const SECRET = 'the secret of the restaurant';

describe('computers of one restaurant let each other in', () => {
  let sessions: IslandSessions;
  let opened: number;

  const letIn = (deviceNo: number, secret = SECRET) => {
    const nonce = newNonce();
    const proof = seal(secret, 'hello', deviceNo, nonce);
    const welcome = sessions.open(SECRET, { deviceNo, nonce, proof });
    return welcome && { ...welcome, nonce };
  };
  const header = (
    session: string,
    count: number,
    url: string,
    secret = SECRET,
  ) =>
    `${session} ${count} ${seal(secret, 'request', session, count, 'GET', url)}`;

  beforeEach(() => {
    opened = 0;
    sessions = new IslandSessions();
    sessions.onOpened(() => (opened += 1));
  });
  afterEach(() => jest.useRealTimers());

  it('only with the secret, and the proof is mutual', () => {
    expect(letIn(2, 'another restaurant')).toBeNull();
    expect(opened).toBe(0);
    const welcome = letIn(2);
    expect(opened).toBe(1);
    expect(
      sealed(
        welcome?.proof ?? '',
        SECRET,
        'welcome',
        welcome?.nonce ?? '',
        welcome?.session ?? '',
      ),
    ).toBe(true);
  });

  it('a request is answered once, for what it asks', () => {
    const { session } = letIn(2) as { session: string };
    const first = header(session, 1, '/log?after=0');
    const check = (words: unknown, url = '/log?after=0') =>
      sessions.check(SECRET, words, 'GET', url);
    expect(check(first, '/clone')).toBeNull();
    expect(check(header(session, 1, '/log?after=0', 'guess'))).toBeNull();
    expect(check(first)).toBe(2);
    expect(check(first)).toBeNull();
    expect(check(header(session, 2, '/log?after=0'))).toBe(2);
    expect(check(header('unknown', 3, '/log?after=0'))).toBeNull();
    expect(check(undefined)).toBeNull();
    expect(check('nonsense')).toBeNull();
  });

  it('knows how many follow: a computer counts once, a silent one does not', () => {
    jest.useFakeTimers();
    letIn(2);
    letIn(2);
    const three = letIn(3) as { session: string };
    expect(sessions.followers).toBe(2);
    jest.advanceTimersByTime(14_000);
    const ask = () =>
      sessions.check(
        SECRET,
        header(three.session, jest.now(), '/log'),
        'GET',
        '/log',
      );
    expect(ask()).toBe(3);
    jest.advanceTimersByTime(14_000);
    expect(sessions.followers).toBe(1);
    // It was busy writing a large copy: still let in, and counted again.
    jest.advanceTimersByTime(30_000);
    expect(sessions.followers).toBe(0);
    expect(ask()).toBe(3);
    expect(sessions.followers).toBe(1);
    jest.advanceTimersByTime(61_000);
    expect(sessions.followers).toBe(0);
    expect(ask()).toBeNull();
  });
});
