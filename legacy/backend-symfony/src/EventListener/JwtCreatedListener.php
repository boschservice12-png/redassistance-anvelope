<?php

namespace App\EventListener;

use App\Entity\User;
use Lexik\Bundle\JWTAuthenticationBundle\Event\JWTCreatedEvent;
use Symfony\Component\EventDispatcher\Attribute\AsEventListener;

/**
 * Adaugă tenant + rol în payload-ul JWT. Frontend-ul le poate citi (decodând
 * token-ul) pentru a afișa rolul curent fără un apel suplimentar.
 */
#[AsEventListener(event: 'lexik_jwt_authentication.on_jwt_created')]
final class JwtCreatedListener
{
    public function __invoke(JWTCreatedEvent $event): void
    {
        $user = $event->getUser();
        if (!$user instanceof User) {
            return;
        }
        $payload = $event->getData();
        $payload['tenant'] = (string) $user->getTenant()->getId();
        $payload['tenant_name'] = $user->getTenant()->getName();
        $payload['role'] = $user->primaryRole();
        $event->setData($payload);
    }
}
