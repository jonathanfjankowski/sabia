<?php

namespace App\Http\Controllers\Admin;

use App\Http\Controllers\Controller;
use App\Models\Profile;
use App\Models\User;
use App\Services\AuditService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Arr;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class UserController extends Controller
{
    public function index(): JsonResponse
    {
        $users = Profile::with('user')
            ->get()
            ->map(fn (Profile $p) => array_merge($p->toArray(), [
                'email' => $p->user?->email ?? '',
            ]));

        return response()->json($users);
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate([
            'email' => 'required|email|unique:users,email',
            'full_name' => 'required|string|max:255',
            'role' => 'in:gestor,operador',
            'is_active' => 'boolean',
            'password' => 'nullable|string|min:8',
        ]);

        DB::transaction(function () use ($data) {
            // users.name é NOT NULL: sem ele o INSERT viola a constraint
            $user = User::create([
                'name' => $data['full_name'],
                'email' => $data['email'],
                // Sem senha informada, nasce aleatória (o fluxo de redefinição
                // ainda não existe — o gestor deve informar uma no cadastro)
                'password' => bcrypt($data['password'] ?? Str::random(20)),
            ]);

            Profile::create([
                'user_id' => $user->id,
                'full_name' => $data['full_name'],
                'role' => $data['role'] ?? 'operador',
                'is_active' => $data['is_active'] ?? true,
            ]);
        });

        AuditService::record('user.create', 'Profile', $data['email'], null, Arr::except($data, ['password']));

        return response()->json(['ok' => true], 201);
    }

    public function update(Request $request, $id): JsonResponse
    {
        $profile = Profile::with('user')->findOrFail($id);
        $old = array_merge($profile->toArray(), ['email' => $profile->user?->email]);

        $data = $request->validate([
            'full_name' => 'sometimes|string|max:255',
            'email' => 'sometimes|email|max:255|unique:users,email,'.$profile->user_id,
            'role' => 'sometimes|in:gestor,operador',
            'is_active' => 'sometimes|boolean',
        ]);

        if (($data['is_active'] ?? true) === false && $profile->user_id === $request->user()?->id) {
            return response()->json(['message' => 'Você não pode desativar sua própria conta'], 422);
        }

        DB::transaction(function () use ($profile, $data) {
            $profileData = Arr::only($data, ['full_name', 'role', 'is_active']);
            if ($profileData !== []) {
                $profile->update($profileData);
            }

            if ($profile->user) {
                $userData = [];
                if (array_key_exists('full_name', $data)) {
                    $userData['name'] = $data['full_name'];
                }
                if (array_key_exists('email', $data)) {
                    $userData['email'] = $data['email'];
                }
                if ($userData !== []) {
                    $profile->user->update($userData);
                }
            }

            if (($data['is_active'] ?? true) === false) {
                $profile->user?->tokens()->delete();
            }
        });

        $profile->refresh()->load('user');
        $new = array_merge($profile->toArray(), ['email' => $profile->user?->email]);

        AuditService::record('user.update', 'Profile', $id, $old, $new);

        return response()->json($new);
    }

    public function resetPassword(Request $request, $id): JsonResponse
    {
        $profile = Profile::with('user')->findOrFail($id);

        if (! $profile->user) {
            return response()->json(['message' => 'Usuário associado não encontrado'], 404);
        }

        $data = $request->validate([
            'password' => 'required|string|min:8|max:255',
            'revoke_tokens' => 'sometimes|boolean',
        ]);

        $revokeTokens = $data['revoke_tokens'] ?? true;

        DB::transaction(function () use ($profile, $data, $revokeTokens) {
            $profile->user->update([
                'password' => bcrypt($data['password']),
            ]);

            if ($revokeTokens) {
                $profile->user->tokens()->delete();
            }
        });

        AuditService::record('user.reset_password', 'Profile', $id, null, [
            'revoked_tokens' => $revokeTokens,
        ]);

        return response()->json(['ok' => true]);
    }

    public function destroy(Request $request, $id): JsonResponse
    {
        $profile = Profile::findOrFail($id);

        if ($profile->user_id === $request->user()?->id) {
            return response()->json(['message' => 'Você não pode desativar sua própria conta'], 422);
        }

        $profile->update(['is_active' => false]);
        $profile->user?->tokens()->delete();

        AuditService::record('user.deactivate', 'Profile', $id, ['is_active' => true], ['is_active' => false]);

        return response()->json(['ok' => true]);
    }
}
