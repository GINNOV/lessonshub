'use server';

import * as actions from './teacherActions';

export async function sendGoldStar(...args: Parameters<typeof actions.sendGoldStar>) {
  return actions.sendGoldStar(...args);
}

export async function updateTeacherBio(...args: Parameters<typeof actions.updateTeacherBio>) {
  return actions.updateTeacherBio(...args);
}

export async function updateTeacherPreferences(...args: Parameters<typeof actions.updateTeacherPreferences>) {
  return actions.updateTeacherPreferences(...args);
}
