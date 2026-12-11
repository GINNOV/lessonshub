'use server';

import * as actions from './adminActions';

export async function assignStudentsToTeacher(...args: Parameters<typeof actions.assignStudentsToTeacher>) {
  return actions.assignStudentsToTeacher(...args);
}

export async function assignTeachersToStudent(...args: Parameters<typeof actions.assignTeachersToStudent>) {
  return actions.assignTeachersToStudent(...args);
}

export async function deleteDailyLessonAutomationJob(...args: Parameters<typeof actions.deleteDailyLessonAutomationJob>) {
  return actions.deleteDailyLessonAutomationJob(...args);
}

export async function deleteUserByAdmin(...args: Parameters<typeof actions.deleteUserByAdmin>) {
  return actions.deleteUserByAdmin(...args);
}

export async function impersonateUser(...args: Parameters<typeof actions.impersonateUser>) {
  return actions.impersonateUser(...args);
}

export async function reassignLesson(...args: Parameters<typeof actions.reassignLesson>) {
  return actions.reassignLesson(...args);
}

export async function runDailyLessonAutomationNow(...args: Parameters<typeof actions.runDailyLessonAutomationNow>) {
  return actions.runDailyLessonAutomationNow(...args);
}

export async function sendTestEmail(...args: Parameters<typeof actions.sendTestEmail>) {
  return actions.sendTestEmail(...args);
}

export async function setAdminPortalAccess(...args: Parameters<typeof actions.setAdminPortalAccess>) {
  return actions.setAdminPortalAccess(...args);
}

export async function signOutAllUsers(...args: Parameters<typeof actions.signOutAllUsers>) {
  return actions.signOutAllUsers(...args);
}

export async function stopImpersonation(...args: Parameters<typeof actions.stopImpersonation>) {
  return actions.stopImpersonation(...args);
}

export async function toggleTakingABreakForUser(...args: Parameters<typeof actions.toggleTakingABreakForUser>) {
  return actions.toggleTakingABreakForUser(...args);
}

export async function toggleUserSuspension(...args: Parameters<typeof actions.toggleUserSuspension>) {
  return actions.toggleUserSuspension(...args);
}

export async function updateAiSettings(...args: Parameters<typeof actions.updateAiSettings>) {
  return actions.updateAiSettings(...args);
}

export async function updateDashboardSettings(...args: Parameters<typeof actions.updateDashboardSettings>) {
  return actions.updateDashboardSettings(...args);
}

export async function updateEmailTemplate(...args: Parameters<typeof actions.updateEmailTemplate>) {
  return actions.updateEmailTemplate(...args);
}

export async function updateLessonPrice(...args: Parameters<typeof actions.updateLessonPrice>) {
  return actions.updateLessonPrice(...args);
}

export async function updateUserPayingStatus(...args: Parameters<typeof actions.updateUserPayingStatus>) {
  return actions.updateUserPayingStatus(...args);
}

export async function updateUserRole(...args: Parameters<typeof actions.updateUserRole>) {
  return actions.updateUserRole(...args);
}

export async function upsertDailyLessonAutomationJob(...args: Parameters<typeof actions.upsertDailyLessonAutomationJob>) {
  return actions.upsertDailyLessonAutomationJob(...args);
}
