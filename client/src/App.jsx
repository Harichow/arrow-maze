import { useEffect, useMemo, useState } from 'react';
import {
  attemptArrow,
  createGameState,
  finishArrowExit,
  getArrowDirection,
  getGameStats,
  restoreArrowAfterError,
} from '../../shared/game/GameEngine.js';
import { generateMaze } from '../../shared/game/MazeGenerator.js';
import { useRoomSession } from './multiplayer/useRoomSession.js';

const GRID_STEP = 40;
const GRID_INSET = 48;
const GRID_DOT_OFFSET = GRID_INSET % GRID_STEP;

function randomSeed() {
  const seed = new Uint32Array(1);
  crypto.getRandomValues(seed);
  return seed[0];
}

function makeRound(difficulty, seed) {
  const maze = generateMaze({ difficulty, seed });
  return { maze, game: createGameState(maze.arrows, maze.boardSize) };
}

const SOLO_DIFFICULTIES = [
  { id: 'easy', label: 'Easy' },
  { id: 'medium', label: 'Medium' },
  { id: 'hard', label: 'Super Hard' },
];

// Arrow points use GRID_INSET + n * GRID_STEP. The dot pattern uses the
// matching remainder, so every path endpoint and turn lands on a dot center.
const toCanvasPoint = ({ x, y }) => [GRID_INSET + x * GRID_STEP, GRID_INSET + y * GRID_STEP];

function ArrowPath({ arrow, boardSize, disabled, onSelect }) {
  const coords = arrow.points.map(toCanvasPoint);
  const last = coords.at(-1);
  const direction = getArrowDirection(arrow.points);
  const tip = [last[0] + direction.dx * 12, last[1] + direction.dy * 12];
  const wing1 = [tip[0] - direction.dx * 16 - direction.dy * 10, tip[1] - direction.dy * 16 + direction.dx * 10];
  const wing2 = [tip[0] - direction.dx * 16 + direction.dy * 10, tip[1] - direction.dy * 16 - direction.dx * 10];
  const line = coords.map(([x, y], index) => `${index === 0 ? 'M' : 'L'} ${x} ${y}`).join(' ');
  const exit = direction.dx > 0 ? boardSize - 1 - arrow.points.at(-1).x
    : direction.dx < 0 ? -arrow.points.at(-1).x
      : direction.dy > 0 ? boardSize - 1 - arrow.points.at(-1).y
        : -arrow.points.at(-1).y;
  const pathLength = arrow.points.slice(1).reduce((length, point, index) => {
    const previous = arrow.points[index];
    return length + (Math.abs(point.x - previous.x) + Math.abs(point.y - previous.y)) * GRID_STEP;
  }, 0);
  const headTravel = Math.abs(exit) * GRID_STEP + GRID_STEP / 2;
  const exitX = direction.dx * headTravel;
  const exitY = direction.dy * headTravel;
  const className = `arrow-path arrow-path--${arrow.status}`;
  const activate = () => { if (!disabled && arrow.status === 'active') onSelect(arrow.id); };
  const pointerDown = (event) => {
    if (disabled || arrow.status !== 'active' || event.button > 0) return;
    event.currentTarget.dataset.pointerDown = String(event.pointerId);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const pointerUp = (event) => {
    if (event.currentTarget.dataset.pointerDown !== String(event.pointerId)) return;
    delete event.currentTarget.dataset.pointerDown;
    activate();
  };
  const pointerCancel = (event) => { delete event.currentTarget.dataset.pointerDown; };

  return (
    <g
      className={className}
      role="button"
      tabIndex={disabled || arrow.status !== 'active' ? -1 : 0}
      aria-label={`Arrow ${arrow.id.replace('arrow-', '')}, points ${direction.dx > 0 ? 'right' : direction.dx < 0 ? 'left' : direction.dy > 0 ? 'down' : 'up'}`}
      aria-disabled={disabled || arrow.status !== 'active'}
      style={{
        '--exit-x': `${exitX}px`,
        '--exit-y': `${exitY}px`,
        '--body-length': pathLength,
      }}
      onPointerDown={pointerDown}
      onPointerUp={pointerUp}
      onPointerCancel={pointerCancel}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate();
        }
      }}
    >
      <path className="arrow-hit-area" d={line} aria-hidden="true" />
      <path className="arrow-stroke" d={line} />
      <path className="arrow-head" d={`M ${tip[0]} ${tip[1]} L ${wing1[0]} ${wing1[1]} L ${wing2[0]} ${wing2[1]} Z`} />
    </g>
  );
}

function DotGrid({ dotStyle = 'classic' }) {
  const style = {
    classic: { radius: 3, fill: 'var(--dot)' },
    soft: { radius: 2.4, fill: 'var(--dot-soft)' },
    bright: { radius: 3.4, fill: 'var(--dot-bright)' },
  }[dotStyle] || { radius: 3, fill: 'var(--dot)' };
  return (
    <pattern id="dot-grid" width={GRID_STEP} height={GRID_STEP} patternUnits="userSpaceOnUse">
      <circle
        cx={GRID_DOT_OFFSET}
        cy={GRID_DOT_OFFSET}
        r={style.radius}
        fill={style.fill}
      />
    </pattern>
  );
}

function Heart({ filled, index }) {
  return (
    <svg className={`heart ${filled ? 'heart--filled' : 'heart--empty'}`} viewBox="0 0 32 30" aria-hidden="true" style={{ '--heart-index': index }}>
      <path d="M16 28.2 3.4 16.5C-4.5 8.6 7.2-3.4 16 5.1c8.8-8.5 20.5 3.5 12.6 11.4L16 28.2Z" />
    </svg>
  );
}

function IconButton({ label, children, onClick, className = '', ariaPressed, disabled = false }) {
  return <button className={`icon-button ${className}`} type="button" aria-label={label} aria-pressed={ariaPressed} disabled={disabled} onClick={onClick}>{children}</button>;
}

function BackIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m0 0 6.5-6.5M5 12l6.5 6.5" /></svg>;
}

function RestartIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.7 9A7.7 7.7 0 1 1 5 15.8M4.5 4.8v4.8h4.8" /></svg>;
}

function GridIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v18M16 3v18M3 8h18M3 16h18" /></svg>;
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60).toString().padStart(2, '0');
  const remainder = (seconds % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function GameScreen({ onBack, match = null, matchStats = null, sendMove = null, ownUsername = '', opponentName = 'Opponent' }) {
  const multiplayer = Boolean(match && sendMove);
  const [soloDifficulty, setSoloDifficulty] = useState('hard');
  const [round, setRound] = useState(() => match
    ? { maze: match.maze, game: createGameState(match.maze.arrows, match.maze.boardSize) }
    : makeRound('hard', randomSeed()));
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState('');
  const [guideVisible, setGuideVisible] = useState(false);
  const [movePending, setMovePending] = useState(false);
  const [zoom, setZoom] = useState(1);
  const { maze, game } = round;
  const localStats = useMemo(() => getGameStats(game), [game]);
  const stats = multiplayer && matchStats?.own ? matchStats.own : localStats;
  const elapsedDisplay = multiplayer ? (matchStats?.own?.elapsedSeconds ?? 0) : elapsed;
  const viewSize = GRID_INSET * 2 + (maze.boardSize - 1) * GRID_STEP;
  const zoomable = maze.boardSize >= 27;

  useEffect(() => {
    if (multiplayer || game.phase !== 'playing') return undefined;
    const timer = window.setInterval(() => setElapsed((time) => time + 1), 1000);
    return () => window.clearInterval(timer);
  }, [game.phase, multiplayer]);

  const showNotice = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 1600);
  };

  const chooseArrow = async (arrowId) => {
    if (movePending) return;
    let result;
    let serverResult;
    if (multiplayer) {
      setMovePending(true);
      try {
        serverResult = await sendMove(arrowId);
        result = attemptArrow(game, arrowId);
        if (!serverResult || serverResult.outcome !== result.outcome) {
          showNotice('The server rejected a move that did not match this board.');
          return;
        }
      } catch (error) {
        showNotice(error.message || 'Move could not reach the server.');
        return;
      } finally {
        setMovePending(false);
      }
    } else {
      result = attemptArrow(game, arrowId);
    }
    if (result.outcome === 'ignored' || result.outcome === 'finished') return;
    setRound((current) => ({ ...current, game: result.state }));
    if (result.outcome === 'blocked') {
      const remainingLives = multiplayer ? serverResult.stats.lives : result.state.lives;
      showNotice(remainingLives === 0 ? 'No hearts left' : `Blocked · ${remainingLives} ${remainingLives === 1 ? 'heart' : 'hearts'} left`);
      window.setTimeout(() => {
        setRound((current) => ({ ...current, game: restoreArrowAfterError(current.game, arrowId) }));
      }, 480);
    } else {
      showNotice(result.state.phase === 'won' ? (multiplayer ? 'Puzzle cleared' : 'Maze cleared!') : 'Arrow cleared');
      window.setTimeout(() => {
        setRound((current) => ({ ...current, game: finishArrowExit(current.game, arrowId) }));
      }, 700);
    }
  };

  const restart = (nextDifficulty = soloDifficulty) => {
    setSoloDifficulty(nextDifficulty);
    setRound(makeRound(nextDifficulty, randomSeed()));
    setElapsed(0);
    setGuideVisible(false);
    setZoom(1);
    showNotice(`New ${nextDifficulty === 'hard' ? 'Super Hard' : nextDifficulty} maze`);
  };

  const toggleGuide = () => {
    const next = !guideVisible;
    setGuideVisible(next);
    showNotice(next ? 'Guide lines on' : 'Guide lines off');
  };

  const adjustZoom = (change) => {
    setZoom((current) => Math.min(2, Math.max(0.65, Math.round((current + change) * 100) / 100)));
  };

  const difficultyLabel = maze.difficulty.toUpperCase();

  return (
    <main className={`app-shell app-shell--${maze.difficulty}`}>
      <header className="game-header">
        <div className="header-actions">
          <IconButton label="Back to menu" onClick={onBack} className="header-action"><BackIcon /></IconButton>
          {!multiplayer && <IconButton label="Restart puzzle" onClick={() => restart()} className="header-action"><RestartIcon /></IconButton>}
        </div>
        <div className="lives" aria-label={`${stats.lives} ${stats.lives === 1 ? 'life' : 'lives'} remaining`}>
          {maze.difficulty === 'hard' && <span className="difficulty-title">Super Hard</span>}
          {[0, 1, 2].map((index) => <Heart key={index} filled={index < stats.lives} index={index} />)}
        </div>
        <div className="header-meta">
          <span className="difficulty"><span className="difficulty-dot" /> {difficultyLabel}</span>
          <span className="timer"><span className="timer-dot" /> {formatTime(elapsedDisplay)}</span>
        </div>
      </header>

      <section className="progress-section" aria-label="Puzzle progress">
        <div className="progress-labels"><span>PUZZLE PROGRESS</span><span>{stats.percentage.toFixed(0)}%</span></div>
        <div className="progress-track" role="progressbar" aria-valuenow={stats.percentage} aria-valuemin="0" aria-valuemax="100" aria-label="Puzzle progress">
          <div className="progress-fill" style={{ width: `${stats.percentage}%` }} />
        </div>
      </section>

      {!multiplayer && (
        <div className="solo-difficulty-bar" role="group" aria-label="Solo difficulty">
          {SOLO_DIFFICULTIES.map((level) => (
            <button
              key={level.id}
              type="button"
              className={`solo-difficulty-btn ${soloDifficulty === level.id ? 'solo-difficulty-btn--active' : ''}`}
              aria-pressed={soloDifficulty === level.id}
              onClick={() => { if (soloDifficulty !== level.id) restart(level.id); }}
            >
              {level.label}
            </button>
          ))}
        </div>
      )}

      {multiplayer && <OpponentStats stats={matchStats?.opponent} username={opponentName} total={stats.total} ownUsername={ownUsername} />}

      <section className="board-stage" aria-label="Arrow maze game board">
        <div className="board-heading">
          <div><span className="eyebrow">{maze.difficulty === 'expert' ? 'THE EXPERT CHALLENGE' : `THE ${difficultyLabel} CHALLENGE`}</span><h1>Find the way out<span>.</span></h1></div>
          <span className="board-count"><strong>{stats.remaining}</strong> LEFT</span>
        </div>

      {zoomable && (
          <div className="board-zoom-controls" aria-label="Maze zoom controls">
            <span>ZOOM</span>
            <button type="button" aria-label="Zoom out" disabled={zoom <= 0.65} onClick={() => adjustZoom(-0.15)}>−</button>
            <strong aria-live="polite">{Math.round(zoom * 100)}%</strong>
            <button type="button" aria-label="Zoom in" disabled={zoom >= 2} onClick={() => adjustZoom(0.15)}>＋</button>
            <button className="zoom-reset" type="button" disabled={zoom === 1} onClick={() => setZoom(1)}>Reset</button>
          </div>
        )}
        <div className={`board-frame ${zoomable ? 'board-frame--zoomable' : ''}`}>
          <svg
            className={`maze-board ${zoomable ? 'maze-board--zoomable' : ''} ${maze.difficulty === 'hard' ? 'maze-board--dense' : ''}`}
            style={zoomable ? { width: `${zoom * 100}%` } : undefined}
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            role="group"
            aria-label={`${stats.remaining} active arrows on a ${maze.difficulty === 'hard' ? 'dense' : 'dotted'} maze`}
          >
            <defs><DotGrid dotStyle={maze.dotStyle} /></defs>
            <rect x="0" y="0" width={viewSize} height={viewSize} fill="url(#dot-grid)" />
            {guideVisible && (
              <g className="board-guide-lines" aria-hidden="true">
                {[...new Set([...Array.from({ length: Math.ceil((maze.boardSize - 1) / 4) + 1 }, (_, index) => Math.min(index * 4, maze.boardSize - 1)), maze.boardSize - 1])].map((index) => {
                  const position = GRID_INSET + index * GRID_STEP;
                  return (
                    <g key={index}>
                      <line x1={position} y1="0" x2={position} y2={viewSize} />
                      <line x1="0" y1={position} x2={viewSize} y2={position} />
                    </g>
                  );
                })}
              </g>
            )}
            <g className="maze-arrows">
              {game.arrows.filter((arrow) => arrow.status !== 'removed').map((arrow) => (
                <ArrowPath
                  key={arrow.id}
                  arrow={arrow}
                  boardSize={maze.boardSize}
                  disabled={game.phase !== 'playing' || movePending || (multiplayer && matchStats?.own?.phase !== 'playing')}
                  onSelect={chooseArrow}
                />
              ))}
            </g>
          </svg>
          <div className="board-glow" aria-hidden="true" />
          {game.phase !== 'playing' && (
            <div className="board-result" role="status">
              <strong>{game.phase === 'won' ? (multiplayer ? 'Puzzle cleared' : 'Maze cleared') : 'Out of hearts'}</strong>
              <span>{game.phase === 'won' ? `All ${stats.total} arrows cleared in ${formatTime(elapsedDisplay)}` : `${stats.cleared} of ${stats.total} arrows cleared`}</span>
              {!multiplayer && <button type="button" onClick={() => restart()}>Play another maze</button>}
            </div>
          )}
        </div>
      </section>

      <footer className="game-footer">
        <div className="footer-note"><span className="live-dot" /> CLEARED {stats.cleared} <span className="stat-divider">/</span> {stats.total} <span className="stat-divider">·</span> {stats.remaining} REMAINING</div>
        <IconButton
          label={guideVisible ? 'Hide guide lines' : 'Show guide lines'}
          onClick={toggleGuide}
          className={`guide-button ${guideVisible ? 'guide-button--active' : ''}`}
          ariaPressed={guideVisible}
        ><GridIcon /></IconButton>
      </footer>
      <div className={`toast ${notice ? 'toast--visible' : ''}`} role="status">{notice}</div>
    </main>
  );
}

function OpponentStats({ stats, username, total, ownUsername }) {
  const opponent = stats || { username, total, cleared: 0, remaining: total, percentage: 0, lives: 3, elapsedSeconds: 0 };
  return (
    <section className="opponent-panel" aria-label="Opponent live progress">
      <div className="opponent-panel-top">
        <div><span className="eyebrow">OPPONENT · {opponent.username || username}</span><strong>{opponent.cleared}<small> / {opponent.total} cleared</small></strong></div>
        <div className="opponent-lives" aria-label={`${opponent.lives} opponent lives remaining`}>
          {[0, 1, 2].map((index) => <Heart key={index} filled={index < opponent.lives} index={index} />)}
        </div>
      </div>
      <div className="opponent-progress-track" role="progressbar" aria-label={`${opponent.username || username} progress`} aria-valuenow={opponent.percentage} aria-valuemin="0" aria-valuemax="100">
        <div className="opponent-progress-fill" style={{ width: `${opponent.percentage}%` }} />
      </div>
      <div className="opponent-panel-bottom"><span>{opponent.percentage.toFixed(1)}% complete</span><span>{opponent.remaining} remaining · {formatTime(opponent.elapsedSeconds)} elapsed</span></div>
      {ownUsername && <span className="sr-only">You are {ownUsername}</span>}
    </section>
  );
}

function HomeScreen({ screen, setScreen, roomSession }) {
  const [username, setUsername] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [howToOpen, setHowToOpen] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (screen === 'create') await roomSession.createRoom(username);
      else await roomSession.joinRoom(roomCode, username);
      setScreen('room');
    } catch {
      // The session hook exposes a readable validation or connection message.
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="app-shell home-shell">
      <div className="home-topline"><span className="brand-mark" aria-hidden="true">↗</span><span>ARROW MAZE</span><span className="home-version">REAL-TIME PUZZLE</span></div>
      <section className="home-content">
        <span className="eyebrow">FOLLOW THE PATH</span>
        <h1 className="home-title">Every move<br />finds a way<span>.</span></h1>
        <p className="home-description">Clear the arrows one by one. Find your rhythm, then race a friend.</p>

        {screen === 'home' ? (
          <div className="home-actions">
            <button className="primary-action" type="button" onClick={() => setScreen('game')}><span>Solo Play</span><span aria-hidden="true">↗</span></button>
            <button className="secondary-action" type="button" onClick={() => { roomSession.setError(''); setScreen('create'); }}><span>Create Room</span><span aria-hidden="true">＋</span></button>
            <button className="secondary-action" type="button" onClick={() => { roomSession.setError(''); setScreen('join'); }}><span>Join Room</span><span aria-hidden="true">→</span></button>
            <button className="how-to-button" type="button" aria-expanded={howToOpen} onClick={() => setHowToOpen((open) => !open)}>How to play <span>{howToOpen ? '−' : '+'}</span></button>
            {howToOpen && <div className="how-to-copy">Tap an arrow to send it toward the edge it points to. Clear paths leave the board; blocked paths cost a heart. You have three lives.</div>}
            {roomSession.message && <p className="form-message form-message--info" role="status">{roomSession.message}</p>}
          </div>
        ) : (
          <form className="room-form" onSubmit={submit}>
            <div className="room-form-heading">
              <button className="text-back" type="button" onClick={() => { roomSession.setError(''); setScreen('home'); }}>← Back</button>
              <h2>{screen === 'create' ? 'Create a room' : 'Join a room'}</h2>
              <p>{screen === 'create' ? 'Invite a friend with a private room code.' : 'Enter your friend’s room code to join.'}</p>
            </div>
            <label className="field-label" htmlFor="player-name">Your username</label>
            <input id="player-name" className="text-field" autoComplete="nickname" maxLength={18} required value={username} onChange={(event) => setUsername(event.target.value)} placeholder="e.g. Hari" />
            {screen === 'join' && <><label className="field-label" htmlFor="room-code">Room code</label><input id="room-code" className="text-field room-code-field" autoComplete="off" maxLength={7} required value={roomCode} onChange={(event) => setRoomCode(event.target.value.toUpperCase())} placeholder="7 character code" /></>}
            {roomSession.error && <p className="form-message" role="alert">{roomSession.error}</p>}
            <button className="primary-action form-submit" type="submit" disabled={busy}>{busy ? 'Connecting…' : screen === 'create' ? 'Create private room' : 'Join room'}</button>
          </form>
        )}
      </section>
      <footer className="home-footer"><span>PUZZLE SOLO OR PLAY WITH A FRIEND</span><span className="home-footer-dot" /></footer>
    </main>
  );
}

function RoomLobby({ room, role, connected, error, onLeave, onRequestStart, onAuthorizeStart, onSetDifficulty }) {
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  const startAction = async (action) => {
    setBusy(true);
    try {
      await action();
    } catch {
      // useRoomSession displays the server or connection error in the lobby.
    } finally {
      setBusy(false);
    }
  };

  const hasBothPlayers = room.playerCount === 2;
  const requestPending = Boolean(room.startRequest);

  return (
    <main className="app-shell home-shell lobby-shell">
      <div className="home-topline"><span className="brand-mark" aria-hidden="true">↗</span><span>ARROW MAZE</span><span className={`connection-pill ${connected ? 'connection-pill--on' : ''}`}><span />{connected ? 'CONNECTED' : 'RECONNECTING'}</span></div>
      <section className="lobby-content">
        <button className="text-back" type="button" onClick={onLeave}>← Leave room</button>
        <span className="eyebrow">PRIVATE MATCH · {role === 'host' ? 'HOST' : 'GUEST'}</span>
        <h1 className="lobby-title">{room.playerCount === 2 ? 'Both players are here.' : role === 'host' ? 'Your room is ready.' : 'You’re in the room.'}</h1>
        <p className="home-description">{!hasBothPlayers ? (role === 'host' ? 'Share the code and wait for your friend to join.' : 'Waiting for another player.') : role === 'guest' ? (requestPending ? 'Waiting for the host to start.' : 'Request a start when you’re ready. The host will start the match.') : (requestPending ? `${room.startRequest.guestUsername} is ready to play.` : 'Waiting for the guest to request a start.')}</p>
        <div className="room-code-panel">
          <span className="eyebrow">ROOM CODE</span>
          <strong>{room.code}</strong>
          <button type="button" onClick={copyCode}>{copied ? 'Copied' : 'Copy code'}</button>
        </div>
        <div className="player-slots" aria-label={`${room.playerCount} of 2 players joined`}>
          {[0, 1].map((index) => {
            const player = room.players[index];
            return <div className={`player-slot ${player ? 'player-slot--joined' : ''}`} key={index}>
              <span className="player-avatar">{player ? player.username.slice(0, 1).toUpperCase() : '·'}</span>
              <span className="player-name">{player?.username || 'Waiting for player'}</span>
              <span className="player-role">{player ? player.role : 'OPEN SLOT'}</span>
            </div>;
          })}
        </div>
        {role === 'host' ? (
          <label className="difficulty-picker">
            <span>CHOOSE PUZZLE LEVEL</span>
            <select value={room.difficulty} disabled={busy || room.status !== 'waiting'} onChange={(event) => startAction(() => onSetDifficulty(event.target.value))}>
              <option value="easy">Easy · 18 arrows</option>
              <option value="medium">Medium · 32 arrows</option>
              <option value="hard">Hard · 75 arrows</option>
            </select>
          </label>
        ) : (
          <p className="guest-difficulty">HOST SELECTED <strong>{room.difficulty.toUpperCase()}</strong></p>
        )}
        <p className="lobby-status" role="status">{room.playerCount === 2 ? '2 / 2 PLAYERS CONNECTED' : '1 / 2 PLAYERS CONNECTED'}</p>
        {role === 'guest' && hasBothPlayers && (
          <button
            className="primary-action lobby-start-button"
            type="button"
            disabled={busy || requestPending || room.status !== 'waiting'}
            onClick={() => startAction(onRequestStart)}
          >
            {busy ? 'Sending request…' : requestPending ? 'Waiting for host to start' : 'Request Start'}
          </button>
        )}
        {role === 'host' && (
          <button
            className="primary-action lobby-start-button"
            type="button"
            disabled={busy || !hasBothPlayers || !requestPending || room.status !== 'waiting'}
            onClick={() => startAction(onAuthorizeStart)}
          >
            {busy ? 'Starting…' : 'Start Match'}
          </button>
        )}
        {error && <p className="form-message lobby-error" role="alert">{error}</p>}
      </section>
    </main>
  );
}

function MatchStartScreen({ match, matchStats, sendMove, room, role, onLeave }) {
  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, match.startAt - match.serverNow));
  const viewSize = GRID_INSET * 2 + (match.maze.boardSize - 1) * GRID_STEP;

  useEffect(() => {
    const deadline = Date.now() + Math.max(0, match.startAt - match.serverNow);
    const update = () => setRemainingMs(deadline - Date.now());
    update();
    const timer = window.setInterval(update, 80);
    return () => window.clearInterval(timer);
  }, [match.matchId, match.serverNow, match.startAt]);

  const countdown = remainingMs > 0 ? String(Math.ceil(remainingMs / 1000)) : remainingMs > -900 ? 'GO!' : 'Puzzle ready';
  const isReady = remainingMs <= -900;

  if (isReady) {
    const ownUsername = room?.players.find((player) => player.role === role)?.username || 'You';
    const opponentName = room?.players.find((player) => player.role !== role)?.username || 'Opponent';
    return <GameScreen match={match} matchStats={matchStats} sendMove={sendMove} ownUsername={ownUsername} opponentName={opponentName} onBack={onLeave} />;
  }

  return (
    <main className="app-shell home-shell match-shell">
      <div className="home-topline"><span className="brand-mark" aria-hidden="true">↗</span><span>ARROW MAZE</span><span className="home-version">MATCH {match.matchId.slice(0, 6).toUpperCase()}</span></div>
      <section className="match-content">
        <span className="eyebrow">{match.maze.difficulty.toUpperCase()} · SAME MAZE FOR BOTH PLAYERS</span>
        <h1 className={`match-countdown ${countdown === 'GO!' ? 'match-countdown--go' : ''}`} aria-live="polite">{countdown}</h1>
        <p className="home-description">Get ready. Your host-authorized match is about to begin.</p>
        <div className="match-board-frame">
          <svg className={`maze-board match-maze-board ${match.maze.difficulty === 'hard' ? 'maze-board--dense' : ''}`} viewBox={`0 0 ${viewSize} ${viewSize}`} role="img" aria-label={`Shared ${match.maze.difficulty} maze with ${match.maze.arrows.length} arrows`}>
            <defs><DotGrid dotStyle={match.maze.dotStyle} /></defs>
            <rect x="0" y="0" width={viewSize} height={viewSize} fill="url(#dot-grid)" />
            <g className="maze-arrows">
              {match.maze.arrows.map((arrow) => <ArrowPath key={arrow.id} arrow={{ ...arrow, status: 'active' }} boardSize={match.maze.boardSize} disabled onSelect={() => {}} />)}
            </g>
          </svg>
        </div>
        <button className="secondary-action match-leave-button" type="button" onClick={onLeave}>Leave match</button>
      </section>
    </main>
  );
}

function MatchResultScreen({ result, onRematch, onHome, busy, error }) {
  const won = result.outcome === 'won';
  const draw = result.outcome === 'draw';
  const headline = draw ? 'It’s a draw' : won ? `${result.winnerUsername} wins!` : result.outcome === 'timeout' ? 'Time out' : 'Out of hearts';
  const detail = draw
    ? 'Both players were eliminated.'
    : won
      ? 'You cleared the maze first.'
      : result.outcome === 'timeout'
        ? `${result.winnerUsername} finished first. Your board timed out.`
        : `${result.winnerUsername} wins after you ran out of hearts.`;

  return (
    <main className="app-shell home-shell result-shell">
      <div className="home-topline"><span className="brand-mark" aria-hidden="true">↗</span><span>ARROW MAZE</span><span className="home-version">MATCH RESULT</span></div>
      <section className="result-content" aria-live="polite">
        <span className="eyebrow">{result.reason === 'completed' ? 'FIRST TO FINISH' : result.reason === 'eliminated' ? 'PLAYER ELIMINATED' : 'MATCH COMPLETE'}</span>
        <div className={`result-trophy ${won ? 'result-trophy--winner' : ''}`} aria-hidden="true">{draw ? '↔' : won ? '🏆' : '⌛'}</div>
        <h1 className="result-title">{headline}</h1>
        <p className="home-description result-description">{detail}</p>
        <div className="result-stats-grid">
          <div><span>YOUR TIME</span><strong>{formatTime(result.own.elapsedSeconds)}</strong><small>{result.own.cleared} / {result.own.total} arrows</small></div>
          <div><span>OPPONENT TIME</span><strong>{formatTime(result.opponent.elapsedSeconds)}</strong><small>{result.opponent.cleared} / {result.opponent.total} arrows</small></div>
          <div><span>DIFFICULTY</span><strong>{result.difficulty.toUpperCase()}</strong></div>
          <div><span>FINAL HEARTS</span><strong>{result.own.lives} · {result.opponent.lives}</strong></div>
        </div>
        {error && <p className="form-message" role="alert">{error}</p>}
        <div className="result-actions">
          <button className="primary-action" type="button" disabled={busy} onClick={onRematch}>{busy ? 'Preparing…' : 'Play Again'}</button>
          <button className="secondary-action" type="button" onClick={onHome}>Return Home</button>
        </div>
      </section>
    </main>
  );
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const [rematchBusy, setRematchBusy] = useState(false);
  const roomSession = useRoomSession();

  const leaveRoom = async () => {
    await roomSession.leaveRoom();
    setScreen('home');
  };

  const requestRematch = async () => {
    setRematchBusy(true);
    try {
      await roomSession.requestRematch();
      setScreen('room');
    } catch {
      // The session hook exposes a readable validation or connection message.
    } finally {
      setRematchBusy(false);
    }
  };

  if (screen === 'game') return <GameScreen onBack={() => setScreen('home')} />;
  if (roomSession.matchResult) {
    return <MatchResultScreen result={roomSession.matchResult} onRematch={requestRematch} onHome={leaveRoom} busy={rematchBusy} error={roomSession.error} />;
  }
  if (roomSession.matchStart) {
    return <MatchStartScreen
      match={roomSession.matchStart}
      matchStats={roomSession.matchStats}
      sendMove={roomSession.sendMove}
      room={roomSession.room}
      role={roomSession.role}
      onLeave={leaveRoom}
    />;
  }
  if (screen === 'room' && roomSession.room) {
    return (
      <RoomLobby
        room={roomSession.room}
        role={roomSession.role}
        connected={roomSession.connected}
        error={roomSession.error}
        onLeave={leaveRoom}
        onRequestStart={roomSession.requestStart}
        onAuthorizeStart={roomSession.authorizeStart}
        onSetDifficulty={roomSession.setDifficulty}
      />
    );
  }
  return <HomeScreen screen={screen} setScreen={setScreen} roomSession={roomSession} />;
}
