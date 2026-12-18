//
//  AuthenticationManager.swift
//  lessonhub-ios
//
//  Created by Gemini on 11/8/25.
//

import Combine
import SwiftUI
import Foundation

@MainActor
class AuthenticationManager: ObservableObject {
    @Published private(set) var isAuthenticated = false
    @Published private(set) var isRestoringSession: Bool

    init(restoreSession: Bool = true) {
        isRestoringSession = restoreSession
    }

    func restoreSession() async {
        guard isRestoringSession else { return }
        defer { isRestoringSession = false }
        do {
            _ = try await UserService().getProfile()
            isAuthenticated = true
        } catch {
            isAuthenticated = false
        }
    }

    func login() {
        isAuthenticated = true
    }

    func logout() {
        isAuthenticated = false
    }
}
