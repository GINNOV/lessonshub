'use server';

import * as actions from './studentActions';

export async function getTeachersForCurrentStudent(...args: Parameters<typeof actions.getTeachersForCurrentStudent>) {
  return actions.getTeachersForCurrentStudent(...args);
}

export async function sendFeedbackToTeachers(...args: Parameters<typeof actions.sendFeedbackToTeachers>) {
  return actions.sendFeedbackToTeachers(...args);
}

export async function submitTeacherRating(...args: Parameters<typeof actions.submitTeacherRating>) {
  return actions.submitTeacherRating(...args);
}
