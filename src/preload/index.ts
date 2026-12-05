import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { ACTION_NAMES, CHANNELS, type AceDrawApi } from '../shared/api';
import type { ClubState } from '../shared/types';

const actions = Object.fromEntries(
  ACTION_NAMES.map((name) => [name, (...args: unknown[]) => ipcRenderer.invoke(CHANNELS.call, name, args)]),
);

const api: AceDrawApi = {
  ...(actions as Omit<AceDrawApi, 'onState' | 'onBell'>),
  onState(listener) {
    const handler = (_event: IpcRendererEvent, state: ClubState) => listener(state);
    ipcRenderer.on(CHANNELS.state, handler);
    return () => ipcRenderer.off(CHANNELS.state, handler);
  },
  onBell(listener) {
    const handler = () => listener();
    ipcRenderer.on(CHANNELS.bell, handler);
    return () => ipcRenderer.off(CHANNELS.bell, handler);
  },
};

contextBridge.exposeInMainWorld('acedraw', api);
