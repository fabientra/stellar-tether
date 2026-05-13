import Phaser from 'phaser';
import { GameScene } from './scenes/GameScene';

const game = new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  backgroundColor: '#05060a',
  scale: {
    mode: Phaser.Scale.RESIZE,
    width: '100%',
    height: '100%',
  },
  physics: {
    default: 'matter',
    matter: {
      gravity: { x: 0, y: 0 },
      enableSleeping: false,
      // Fixed timestep keeps stiff constraints stable at high speed.
      // (Matter runs internally at 60Hz; Phaser drives it from RAF.)
    },
  },
  fps: { target: 60, forceSetTimeOut: false },
  scene: [GameScene],
});

// Expose for debugging in dev only.
(window as unknown as { game: Phaser.Game }).game = game;
