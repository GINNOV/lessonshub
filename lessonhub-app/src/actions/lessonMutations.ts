'use server';

import * as actions from './lessonActions';

export async function deleteLesson(...args: Parameters<typeof actions.deleteLesson>) {
  return actions.deleteLesson(...args);
}

export async function duplicateLesson(...args: Parameters<typeof actions.duplicateLesson>) {
  return actions.duplicateLesson(...args);
}

export async function ensureLessonShareLink(...args: Parameters<typeof actions.ensureLessonShareLink>) {
  return actions.ensureLessonShareLink(...args);
}

export async function extendDeadline(...args: Parameters<typeof actions.extendDeadline>) {
  return actions.extendDeadline(...args);
}

export async function failAssignment(...args: Parameters<typeof actions.failAssignment>) {
  return actions.failAssignment(...args);
}

export async function generateShareLink(...args: Parameters<typeof actions.generateShareLink>) {
  return actions.generateShareLink(...args);
}

export async function gradeAssignment(...args: Parameters<typeof actions.gradeAssignment>) {
  return actions.gradeAssignment(...args);
}

export async function requestStudentExtension(...args: Parameters<typeof actions.requestStudentExtension>) {
  return actions.requestStudentExtension(...args);
}

export async function saveComposerAssignmentDraft(...args: Parameters<typeof actions.saveComposerAssignmentDraft>) {
  return actions.saveComposerAssignmentDraft(...args);
}

export async function saveLyricAssignmentDraft(...args: Parameters<typeof actions.saveLyricAssignmentDraft>) {
  return actions.saveLyricAssignmentDraft(...args);
}

export async function saveMultiChoiceAssignmentDraft(...args: Parameters<typeof actions.saveMultiChoiceAssignmentDraft>) {
  return actions.saveMultiChoiceAssignmentDraft(...args);
}

export async function saveStandardAssignmentDraft(...args: Parameters<typeof actions.saveStandardAssignmentDraft>) {
  return actions.saveStandardAssignmentDraft(...args);
}

export async function sendCustomEmailToAssignedStudents(...args: Parameters<typeof actions.sendCustomEmailToAssignedStudents>) {
  return actions.sendCustomEmailToAssignedStudents(...args);
}

export async function sendManualReminder(...args: Parameters<typeof actions.sendManualReminder>) {
  return actions.sendManualReminder(...args);
}

export async function startFreeLesson(...args: Parameters<typeof actions.startFreeLesson>) {
  return actions.startFreeLesson(...args);
}

export async function submitComposerAssignment(...args: Parameters<typeof actions.submitComposerAssignment>) {
  return actions.submitComposerAssignment(...args);
}

export async function submitFlashcardAssignment(...args: Parameters<typeof actions.submitFlashcardAssignment>) {
  return actions.submitFlashcardAssignment(...args);
}

export async function submitMultiChoiceAssignment(...args: Parameters<typeof actions.submitMultiChoiceAssignment>) {
  return actions.submitMultiChoiceAssignment(...args);
}

export async function submitStandardAssignment(...args: Parameters<typeof actions.submitStandardAssignment>) {
  return actions.submitStandardAssignment(...args);
}
