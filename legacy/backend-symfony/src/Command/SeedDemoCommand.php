<?php

namespace App\Command;

use App\Entity\Tenant;
use App\Entity\User;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Console\Attribute\AsCommand;
use Symfony\Component\Console\Command\Command;
use Symfony\Component\Console\Input\InputInterface;
use Symfony\Component\Console\Output\OutputInterface;
use Symfony\Component\Console\Style\SymfonyStyle;
use Symfony\Component\PasswordHasher\Hasher\UserPasswordHasherInterface;

/**
 * Seed demo: un service + 4 utilizatori (câte unul per rol). Parola: „demo".
 * Rulează: php bin/console app:seed-demo
 */
#[AsCommand(name: 'app:seed-demo', description: 'Creează un tenant demo + utilizatori per rol')]
final class SeedDemoCommand extends Command
{
    public function __construct(
        private readonly EntityManagerInterface $em,
        private readonly UserPasswordHasherInterface $hasher,
    ) {
        parent::__construct();
    }

    protected function execute(InputInterface $input, OutputInterface $output): int
    {
        $io = new SymfonyStyle($input, $output);

        $tenant = new Tenant('Atelier Demo SRL');
        $tenant->setPhone('+40712345678');
        $this->em->persist($tenant);

        $users = [
            ['receptie@atelier.ro',  'ROLE_RECEPTIE'],
            ['depozit@atelier.ro',   'ROLE_DEPOZITAR'],
            ['mester@atelier.ro',    'ROLE_MESTER'],
            ['admin@atelier.ro',     'ROLE_ADMIN'],
        ];
        foreach ($users as [$username, $role]) {
            $u = new User($username, $tenant);
            $u->setRoles([$role]);
            $u->setPassword($this->hasher->hashPassword($u, 'demo'));
            $this->em->persist($u);
            $io->writeln(sprintf('  %-22s %s', $username, $role));
        }

        $this->em->flush();
        $io->success('Tenant demo creat. Parola pentru toți: „demo".');

        return Command::SUCCESS;
    }
}
