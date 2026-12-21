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

function randomSeed() {
  const seed = new Uint32Array(1);
  crypto.getRandomValues(seed);
  return seed[0];
}

function makeRound(seed) {
  const maze = generateMaze({ difficulty: 'expert', seed });
  return { maze, game: createGameState(maze.arrows, maze.boardSize) };
}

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
      onClick={activate}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          activate();
        }
      }}
    >
      <path className="arrow-stroke" d={line} />
      <path className="arrow-head" d={`M ${tip[0]} ${tip[1]} L ${wing1[0]} ${wing1[1]} L ${wing2[0]} ${wing2[1]} Z`} />
    </g>
  );
}

function DotGrid({ boardSize }) {
  return (
    <pattern id="dot-grid" width={GRID_STEP} height={GRID_STEP} patternUnits="userSpaceOnUse">
      <circle
        cx={GRID_INSET % GRID_STEP}
        cy={GRID_INSET % GRID_STEP}
        r="3"
        fill="var(--dot)"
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

function IconButton({ label, children, onClick, className = '', ariaPressed }) {
  return <button className={`icon-button ${className}`} type="button" aria-label={label} aria-pressed={ariaPressed} onClick={onClick}>{children}</button>;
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

function GameScreen({ onBack }) {
  const [round, setRound] = useState(() => makeRound(randomSeed()));
  const [elapsed, setElapsed] = useState(0);
  const [notice, setNotice] = useState('');
  const [guideVisible, setGuideVisible] = useState(false);
  const { maze, game } = round;
  const stats = useMemo(() => getGameStats(game), [game]);
  const viewSize = GRID_INSET * 2 + (maze.boardSize - 1) * GRID_STEP;

  useEffect(() => {
    if (game.phase !== 'playing') return undefined;
    const timer = window.setInterval(() => setElapsed((time) => time + 1), 1000);
    return () => window.clearInterval(timer);
  }, [game.phase]);

  const showNotice = (message) => {
    setNotice(message);
    window.setTimeout(() => setNotice(''), 1600);
  };

  const chooseArrow = (arrowId) => {
    const result = attemptArrow(game, arrowId);
    if (result.outcome === 'ignored' || result.outcome === 'finished') return;
    setRound((current) => ({ ...current, game: result.state }));
    if (result.outcome === 'blocked') {
      showNotice(result.state.phase === 'lost' ? 'No hearts left' : `Blocked · ${result.state.lives} ${result.state.lives === 1 ? 'heart' : 'hearts'} left`);
      window.setTimeout(() => {
        setRound((current) => ({ ...current, game: restoreArrowAfterError(current.game, arrowId) }));
      }, 480);
    } else {
      showNotice(result.state.phase === 'won' ? 'Maze cleared!' : 'Arrow cleared');
      window.setTimeout(() => {
        setRound((current) => ({ ...current, game: finishArrowExit(current.game, arrowId) }));
      }, 700);
    }
  };

  const restart = () => {
    setRound(makeRound(randomSeed()));
    setElapsed(0);
    setGuideVisible(false);
    showNotice('New maze generated');
  };

  const toggleGuide = () => {
    const next = !guideVisible;
    setGuideVisible(next);
    showNotice(next ? 'Guide lines on' : 'Guide lines off');
  };

  const difficultyLabel = maze.difficulty.toUpperCase();

  return (
    <main className="app-shell">
      <header className="game-header">
        <div className="header-actions">
          <IconButton label="Back to menu" onClick={onBack} className="header-action"><BackIcon /></IconButton>
          <IconButton label="Restart puzzle" onClick={restart} className="header-action"><RestartIcon /></IconButton>
        </div>
        <div className="lives" aria-label={`${stats.lives} ${stats.lives === 1 ? 'life' : 'lives'} remaining`}>
          {[0, 1, 2].map((index) => <Heart key={index} filled={index < stats.lives} index={index} />)}
        </div>
        <div className="header-meta">
          <span className="difficulty"><span className="difficulty-dot" /> {difficultyLabel}</span>
          <span className="timer"><span className="timer-dot" /> {formatTime(elapsed)}</span>
        </div>
      </header>

      <section className="progress-section" aria-label="Puzzle progress">
        <div className="progress-labels"><span>PUZZLE PROGRESS</span><span>{stats.percentage.toFixed(0)}%</span></div>
        <div className="progress-track" role="progressbar" aria-valuenow={stats.percentage} aria-valuemin="0" aria-valuemax="100" aria-label="Puzzle progress">
          <div className="progress-fill" style={{ width: `${stats.percentage}%` }} />
        </div>
      </section>

      <section className="board-stage" aria-label="Arrow maze game board">
        <div className="board-heading">
          <div><span className="eyebrow">{maze.difficulty === 'expert' ? 'THE EXPERT CHALLENGE' : `THE ${difficultyLabel} CHALLENGE`}</span><h1>Find the way out<span>.</span></h1></div>
          <span className="board-count"><strong>{stats.remaining}</strong> LEFT</span>
        </div>

        <div className="board-frame">
          <svg
            className="maze-board"
            viewBox={`0 0 ${viewSize} ${viewSize}`}
            role="group"
            aria-label={`${stats.remaining} active arrows on a dotted maze`}
          >
            <defs><DotGrid boardSize={maze.boardSize} /></defs>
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
                  disabled={game.phase !== 'playing'}
                  onSelect={chooseArrow}
                />
              ))}
            </g>
          </svg>
          <div className="board-glow" aria-hidden="true" />
          {game.phase !== 'playing' && (
            <div className="board-result" role="status">
              <strong>{game.phase === 'won' ? 'Maze cleared' : 'Out of hearts'}</strong>
              <span>{game.phase === 'won' ? `All ${stats.total} arrows cleared in ${formatTime(elapsed)}` : `${stats.cleared} of ${stats.total} arrows cleared`}</span>
              <button type="button" onClick={restart}>Play another maze</button>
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

function RoomLobby({ room, role, connected, onLeave }) {
  const [copied, setCopied] = useState(false);
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  };

  return (
    <main className="app-shell home-shell lobby-shell">
      <div className="home-topline"><span className="brand-mark" aria-hidden="true">↗</span><span>ARROW MAZE</span><span className={`connection-pill ${connected ? 'connection-pill--on' : ''}`}><span />{connected ? 'CONNECTED' : 'RECONNECTING'}</span></div>
      <section className="lobby-content">
        <button className="text-back" type="button" onClick={onLeave}>← Leave room</button>
        <span className="eyebrow">PRIVATE MATCH · {role === 'host' ? 'HOST' : 'GUEST'}</span>
        <h1 className="lobby-title">{room.playerCount === 2 ? 'Both players are here.' : role === 'host' ? 'Your room is ready.' : 'You’re in the room.'}</h1>
        <p className="home-description">{room.playerCount === 2 ? 'The room is ready for the host to continue.' : role === 'host' ? 'Share the code and wait for your friend to join.' : 'Waiting for the host.'}</p>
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
        <p className="lobby-status" role="status">{room.playerCount === 2 ? '2 / 2 PLAYERS CONNECTED' : '1 / 2 PLAYERS CONNECTED'}</p>
      </section>
    </main>
  );
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const roomSession = useRoomSession();

  const leaveRoom = async () => {
    await roomSession.leaveRoom();
    setScreen('home');
  };

  if (screen === 'game') return <GameScreen onBack={() => setScreen('home')} />;
  if (screen === 'room' && roomSession.room) {
    return <RoomLobby room={roomSession.room} role={roomSession.role} connected={roomSession.connected} onLeave={leaveRoom} />;
  }
  return <HomeScreen screen={screen} setScreen={setScreen} roomSession={roomSession} />;
}
