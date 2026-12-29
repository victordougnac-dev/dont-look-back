import './style.css';
import { GameEngine } from './game/GameEngine';
import { GreenEntityModel } from './entity/GreenEntityModel';
import { GreenEntityAI } from './entity/GreenEntityAI';
import { ScareDirector } from './systems/ScareDirector';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const uiRoot = document.getElementById('ui-root') as HTMLElement;

new GameEngine(
  canvas,
  uiRoot,
  (scene, level, quality, audio, hud, sharedMemory) => {
    const entityModel = new GreenEntityModel(quality);
    scene.add(entityModel.rig.root);

    const entityAI = new GreenEntityAI(entityModel, level, audio);
    const scareDirector = new ScareDirector(entityAI, level, audio, hud, sharedMemory);

    return {
      update: (dt, player, _level, flashlight, camera) =>
        scareDirector.update(dt, player, flashlight, camera),
      getAI: () => entityAI,
      getDirector: () => scareDirector,
      getEntityModel: () => entityModel,
      dispose: () => {
        scene.remove(entityModel.rig.root);
        entityModel.dispose();
      },
    };
  },
  { startInTestMode: false, allowTestModeButton: false, disablePointerLock: false }
);
